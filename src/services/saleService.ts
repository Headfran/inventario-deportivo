import { db } from './firebase';
import {
  collection, doc, runTransaction, onSnapshot, query, orderBy, Timestamp, limit,
} from 'firebase/firestore';
import { Sale } from '../types/sale';
import { Product } from '../types/inventory';
import { bumpCatalogVersion, resolveProductDocumentId } from './productService';

/**
 * Elimina recursivamente los `undefined` de un objeto para que Firestore no los rechace,
 * SIN romper los Timestamps (que son instancias de clase, no objetos planos).
 */
const sanitizeForFirestore = (obj: any): any => {
  if (obj === null || obj === undefined) return obj;
  if (obj instanceof Timestamp) return obj;
  // Duck-typing de seguridad por si el bundler crea dos copias de Timestamp
  if (
    typeof obj === 'object' &&
    typeof obj.toDate === 'function' &&
    typeof obj.seconds === 'number' &&
    typeof obj.nanoseconds === 'number'
  ) {
    return obj;
  }
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  if (typeof obj === 'object') {
    const out: Record<string, any> = {};
    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (val !== undefined) out[key] = sanitizeForFirestore(val);
    }
    return out;
  }
  return obj;
};

const normalizeStockToken = (value: any): string =>
  String(value ?? '').trim().toLowerCase();

export const createSale = async (
  saleData: Omit<Sale, 'id' | 'createdAt'>,
  saleId?: string
): Promise<string> => {
  const rawItems = saleData.items || [];
  if (rawItems.length === 0) {
    throw new Error('La venta no tiene artículos.');
  }

  // Resolver IDs históricos que pudieran venir como SKU/código antes de abrir
  // la transacción (las transacciones de Firestore no permiten queries).
  const resolvedByRawId = new Map<string, string>();
  for (const item of rawItems) {
    const rawId = String(item.productId || '').trim();
    if (!rawId) {
      throw new Error(`El artículo "${item.name}" no tiene un producto asociado.`);
    }
    if (resolvedByRawId.has(rawId)) continue;

    let resolvedId = await resolveProductDocumentId(rawId);
    if (!resolvedId && item.productCode) {
      resolvedId = await resolveProductDocumentId(item.productCode);
    }
    if (!resolvedId) {
      throw new Error(`El producto "${item.name}" ya no existe en el inventario.`);
    }
    resolvedByRawId.set(rawId, resolvedId);
  }

  const normalizedItems = rawItems.map((item) => ({
    ...item,
    productId: resolvedByRawId.get(String(item.productId || '').trim()) as string,
  }));

  const createdSaleId = await runTransaction(db, async (transaction) => {
    // La lectura del ID de la venta va primero: si el cliente ya la creó
    // (reintento tras perder la respuesta de red) no se vuelve a descontar.
    const newSaleRef = saleId
      ? doc(collection(db, 'sales'), saleId)
      : doc(collection(db, 'sales'));
    const existingSale = await transaction.get(newSaleRef);
    if (existingSale.exists()) return newSaleRef.id;

    const productIds = Array.from(new Set(normalizedItems.map((item) => item.productId)));
    const productRefs = productIds.map((id) => doc(db, 'products', id));
    const productDocs = await Promise.all(productRefs.map((ref) => transaction.get(ref)));

    const productMap: Record<string, Product> = {};
    productDocs.forEach((docSnap, index) => {
      const currentId = productIds[index];
      if (!docSnap.exists()) {
        throw new Error(`El producto con ID "${currentId}" ya no existe.`);
      }
      const data = docSnap.data() as Product;
      if (data.deleted) {
        throw new Error(`El producto "${data.name || currentId}" está eliminado.`);
      }
      productMap[currentId] = { id: docSnap.id || currentId, ...data } as Product;
    });

    // Acumular líneas repetidas (mismo producto/color/talla) ANTES de descontar.
    const aggregated = new Map<
      string,
      { productId: string; color: string; size: string; quantity: number; name: string }
    >();

    for (const item of normalizedItems) {
      const quantity = Number(item.quantity) || 0;
      if (quantity <= 0) {
        throw new Error(`Cantidad inválida para "${item.name}".`);
      }

      const key = `${item.productId}|${normalizeStockToken(item.color)}|${normalizeStockToken(item.size)}`;
      const current = aggregated.get(key);
      aggregated.set(key, {
        productId: item.productId,
        color: item.color,
        size: item.size,
        quantity: (current?.quantity || 0) + quantity,
        name: item.name,
      });
    }

    for (const line of aggregated.values()) {
      const prod = productMap[line.productId];
      if (!prod) throw new Error(`Producto no encontrado: ${line.name}`);

      const variants = prod.variants || [];
      const variantIndex = variants.findIndex(
        (v) => normalizeStockToken(v.color) === normalizeStockToken(line.color)
      );
      if (variantIndex === -1) {
        throw new Error(`La variante "${line.color}" no existe en ${prod.name}`);
      }

      const sizes = variants[variantIndex].sizes || [];
      const sizeIndex = sizes.findIndex(
        (s) => normalizeStockToken(s.size) === normalizeStockToken(line.size)
      );
      if (sizeIndex === -1) {
        throw new Error(
          `La talla "${line.size}" no existe para el color ${line.color} de ${prod.name}`
        );
      }

      const currentStock = Number(sizes[sizeIndex].stock) || 0;
      if (currentStock < line.quantity) {
        throw new Error(
          `Stock insuficiente para "${prod.name}" (${line.color} - Talla ${line.size}). ` +
          `Disponible: ${currentStock}, Solicitado: ${line.quantity}`
        );
      }

      sizes[sizeIndex].stock = currentStock - line.quantity;
      variants[variantIndex].sizes = sizes;
      prod.variants = variants;
    }

    // Actualización de stock con el mismo formato numérico que usa el delta
    // del catálogo público.
    productIds.forEach((id) => {
      const updatedProd = productMap[id];
      transaction.update(doc(db, 'products', id), {
        variants: updatedProd.variants,
        updatedAt: Date.now(),
      });
    });

    const newSaleData = sanitizeForFirestore({
      ...saleData,
      items: normalizedItems,
      ...(saleId ? { clientSaleId: saleId } : {}),
      createdAt: Timestamp.now(),
    });
    transaction.set(newSaleRef, newSaleData);

    return newSaleRef.id;
  });

  // Refuerzo (fuera de la transacción) para que los suscriptores del catálogo
  // reciban la versión nueva incluso si ya había una venta idempotente.
  await bumpCatalogVersion();
  return createdSaleId;
};

export const subscribeToSales = (
  callback: (sales: Sale[]) => void,
  options?: { limit?: number }
) => {
  const maxDocs = options?.limit ?? 100;
  const q = query(
    collection(db, 'sales'),
    orderBy('createdAt', 'desc'),
    limit(maxDocs)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const salesList: Sale[] = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      })) as Sale[];
      callback(salesList);
    },
    (error) => {
      console.error('Error escuchando ventas:', error);
    }
  );
};
