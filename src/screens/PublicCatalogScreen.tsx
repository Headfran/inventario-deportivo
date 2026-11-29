import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Image, TextInput, Modal, FlatList, Animated, useWindowDimensions, ActivityIndicator } from 'react-native';
import { Search, MessageCircle, Lock, X, ShoppingBag, SlidersHorizontal, RotateCcw, Check, Tag, ChevronLeft, ChevronRight, Eye, ShoppingCart, Trash2, Plus, Minus, ZoomIn, RefreshCw } from 'lucide-react-native';
import { Product } from '../types/inventory';
import {
   getCatalogVersion,
   subscribeToCatalogVersion,
   fetchProductsDelta,
   fetchPublicProducts,
   toPublicProducts,
   readPublicCatalogCache,
   writePublicCatalogCache,
   readPublicCatalogVersion,
   writePublicCatalogVersion,
} from '../services/productService';
import { filterProducts, FilterOptions } from '../utils/productFilters';
import { Cover } from '../components/Cover';
import { LIGHT, Tone, display, ease, nd, reduced, useEnter, getColorHex } from '../design';
import {
   WHOLESALE_THRESHOLD,
   countWholesalePieces,
   getPieceMultiplier,
   isWholesaleQuantity,
   resolveProductPrices,
} from '../utils/pricingUtils';
import { openExternalLink } from '../utils/htmlUtils';

interface Props {
   onOpenStaffAccess: () => void;
   logoUri?: string;
}

interface CartItem {
   cartId: string;
   product: Product;
   color: string;
   size: string;
   quantity: number;
}

const GRAY = {
   900: '#121214',
   800: '#18181B',
   700: '#27272A',
   600: '#3F3F46',
   500: '#52525B',
   400: '#71717A',
   300: '#A1A1AA',
   200: '#E4E4E7',
   100: '#F4F4F5',
};

const DEFAULT_LOGO = require('../../assets/logo.jpg');

const T: Tone = LIGHT;
const MAX = 1400;
const ITEMS_PER_PAGE = 20;

const BRAND_SLUGS: Record<string, string> = {
   nike: 'nike', adidas: 'adidas', puma: 'puma', underarmour: 'underarmour', ua: 'underarmour', reebok: 'reebok',
   jordan: 'airjordan', newbalance: 'newbalance', nb: 'newbalance', champion: 'champion', fila: 'fila', asics: 'asics',
   converse: 'converse', vans: 'vans', uniqlo: 'uniqlo', uq: 'uniqlo', on: 'oncloud', onrunning: 'onrunning',
   umbro: 'umbro', kappa: 'kappa', lotto: 'lotto', oakley: 'oakley', hummel: 'hummel',
};

const getBrandLogoUrl = (brandName: string): string | null => {
   const slug = BRAND_SLUGS[brandName.toLowerCase().replace(/[^a-z0-9]/g, '')];
   return slug ? `https://cdn.simpleicons.org/${slug}/${T.inkMute.slice(1)}` : null;
};

const BrandLogoItem: React.FC<{ brandName: string; isSelected: boolean }> = ({ brandName, isSelected }) => {
   const [hasError, setHasError] = useState(false);
   const logoUrl = getBrandLogoUrl(brandName);

   if (logoUrl && !hasError) {
      return <Image source={{ uri: logoUrl }} style={styles.brandLogoImg} resizeMode="contain" onError={() => setHasError(true)} />;
   }
   return (
      <View style={[styles.avatar, isSelected && { backgroundColor: GRAY[700] }]}>
         <Text style={[styles.avatarText, isSelected && { color: '#FFFFFF' }]}>{brandName.charAt(0).toUpperCase()}</Text>
      </View>
   );
};

const GalaxyBackground = React.memo(() => {
   const stars = useRef(
      Array.from({ length: 28 }).map(() => ({
         top: Math.random() * 100,
         left: Math.random() * 100,
         size: Math.random() * 3 + 1,
         anim: new Animated.Value(Math.random()),
      }))
   ).current;

   useEffect(() => {
      if (reduced()) return;
      const animations = stars.map((star) =>
         Animated.loop(
            Animated.sequence([
               Animated.timing(star.anim, {
                  toValue: 1,
                  duration: 1500 + Math.random() * 2500,
                  easing: ease,
                  useNativeDriver: nd,
               }),
               Animated.timing(star.anim, {
                  toValue: 0.2,
                  duration: 1500 + Math.random() * 2500,
                  easing: ease,
                  useNativeDriver: nd,
               }),
            ])
         )
      );
      animations.forEach((a) => a.start());
      return () => animations.forEach((a) => a.stop());
   }, []);

   return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
         {stars.map((star, index) => (
            <Animated.View
               key={index}
               style={{
                  position: 'absolute',
                  top: `${star.top}%`,
                  left: `${star.left}%`,
                  width: star.size,
                  height: star.size,
                  borderRadius: star.size / 2,
                  backgroundColor: index % 3 === 0 ? GRAY[200] : GRAY[400],
                  opacity: star.anim,
                  shadowColor: '#FFFFFF',
                  shadowOpacity: 0.4,
                  shadowRadius: 3,
               }}
            />
         ))}
      </View>
   );
});

const totalStock = (p: Product) =>
   (p.variants || []).reduce((a, v) => a + (v.sizes || []).reduce((b, s) => b + (Number(s.stock) || 0), 0), 0);

const sizeRun = (p: Product): [string, boolean][] => {
   const m = new Map<string, boolean>();
   (p.variants || []).forEach((v) => (v.sizes || []).forEach((s) => m.set(s.size, !!m.get(s.size) || Number(s.stock) > 0)));
   return Array.from(m.entries());
};

const Chip = ({ label, active, onPress, left }: { label: string; active: boolean; onPress: () => void; left?: React.ReactNode }) => (
   <Pressable onPress={onPress} style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.pressed]}>
      {left}
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
   </Pressable>
);

const ActiveChip = ({ onPress, children }: { onPress: () => void; children: React.ReactNode }) => (
   <Pressable style={styles.activeChip} onPress={onPress}>
      {children}
      <X size={12} color="#FFFFFF" />
   </Pressable>
);

const TOP_CATEGORIES = new Set(['Camisas', 'Franelillas', 'Shorts']);

const getCategoryDisplayLabel = (cat: string): string => {
   if (cat === 'all') return 'Todas';
   if (TOP_CATEGORIES.has(cat)) return `${cat} Top`;
   return cat;
};

const ProductCard = React.memo(({ item, width, compact, onOpen, onZoom }: { item: Product; width: number; compact: boolean; onOpen: (p: Product) => void; onZoom: (uri: string, name: string) => void }) => {
   const stock = totalStock(item);
   const out = stock === 0;
   const low = stock > 0 && stock <= 3;
   const variants = item.variants || [];
   const run = sizeRun(item).slice(0, 6);
   const mainImgUri = item.images?.[0];
   const retailPrice = Number(item.price || 0);
   // Si no hay precio mayor configurado se muestra/cobra el detal: nunca se inventa.
   const wholesalePrice = resolveProductPrices(item, true).unitPriceUSD;

   return (
      <Pressable
         style={({ pressed }) => [{ width }, styles.cardContainer, pressed && styles.pressedCard]}
         onPress={() => onOpen(item)}
      >
         <View style={styles.photo}>
            <Cover uri={mainImgUri} name={item.name} bg={GRAY[100]} fg={GRAY[300]} style={[styles.cardImg, out && { opacity: 0.45 }]} />

            {(out || low) && (
               <View style={[styles.badge, out ? { backgroundColor: GRAY[900] } : { backgroundColor: GRAY[700] }]}>
                  <Text style={[styles.badgeText, { color: '#FFFFFF' }]}>{out ? 'Agotado' : 'Últimas unidades'}</Text>
               </View>
            )}

            {variants.length > 0 && (
               <View style={styles.swatches}>
                  {variants.slice(0, 4).map((vr, i) => (
                     <View key={i} style={[styles.dot, { backgroundColor: getColorHex(vr.color) }]} />
                  ))}
                  {variants.length > 4 && <Text style={styles.dotsMore}>+{variants.length - 4}</Text>}
               </View>
            )}

            <Pressable
               style={styles.cardZoomBtn}
               onPress={(e) => {
                  e.stopPropagation();
                  if (mainImgUri) onZoom(mainImgUri, item.name);
               }}
            >
               <ZoomIn size={14} color="#FFFFFF" />
            </Pressable>
         </View>

         <View style={styles.meta}>
            <Text style={[styles.cardBrand, compact && { fontSize: 11 }]} numberOfLines={1}>{item.brand}</Text>
            <Text style={[styles.cardName, compact ? styles.cardNameMobile : { fontSize: 15 }]} numberOfLines={2}>{item.name}</Text>

            {run.length > 0 && (
               <View style={styles.sizes}>
                  {run.map(([sz, ok]) => (
                     <View key={sz} style={[styles.sizeBox, ok ? styles.sizeBoxOk : styles.sizeBoxOff]}>
                        <Text style={[styles.sizeBoxText, !ok && styles.sizeOff]}>{sz}</Text>
                     </View>
                  ))}
               </View>
            )}

            {retailPrice > 0 && (
               <View style={styles.cardPricesStack}>
                  <View style={styles.cardPriceRowLeft}>
                     <Text style={[styles.cardPriceLabel, compact && { fontSize: 10 }]}>DETAL:</Text>
                     <Text style={[styles.cardPriceValue, compact && { fontSize: 15 }]}>${retailPrice.toFixed(2)}</Text>
                  </View>
                  <View style={styles.cardPriceRowLeft}>
                     <Text style={[styles.cardPriceLabelWholesale, compact && { fontSize: 10 }]}>MAYOR:</Text>
                     <Text style={[styles.cardPriceValueWholesale, compact && { fontSize: 15 }]}>${wholesalePrice.toFixed(2)}</Text>
                  </View>
               </View>
            )}
         </View>

         <View style={styles.actionRow}>
            <View style={styles.detailsBtn}>
               <Eye size={15} color="#FFFFFF" />
               <Text style={[styles.detailsBtnText, compact && { fontSize: 12 }]}>Ver Detalles</Text>
            </View>
         </View>
      </Pressable>
   );
});

export const PublicCatalogScreen: React.FC<Props> = ({ onOpenStaffAccess, logoUri }) => {
   const [products, setProducts] = useState<Product[]>([]);
   const [isLoadingProducts, setIsLoadingProducts] = useState(true);
   const [logoFailed, setLogoFailed] = useState(false);
   const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
   const [detailProduct, setDetailProduct] = useState<Product | null>(null);
   const [selectedImageIndex, setSelectedImageIndex] = useState(0);
   const [searchFocused, setSearchFocused] = useState(false);
   const [currentPage, setCurrentPage] = useState(1);

   const [detailZoomUri, setDetailZoomUri] = useState<string | null>(null);

   const [cart, setCart] = useState<CartItem[]>([]);
   const [isCartModalOpen, setIsCartModalOpen] = useState(false);
   const [selectedColor, setSelectedColor] = useState<string>('');
   const [selectedSize, setSelectedSize] = useState<string>('');
   const [quantity, setQuantity] = useState<number>(1);

   // 👈 CAMBIO 1: Categoría inicial en 'Camisas'
   const [filters, setFilters] = useState<FilterOptions>({ query: '', category: 'Camisas', brand: '', color: '', size: '', status: 'all' });

   const mergeProducts = useCallback((cached: Product[], updated: Product[], deletedIds: string[]) => {
      const map = new Map<string, Product>();
      // Caché y delta se proyectan SIEMPRE a campos públicos antes de tocar
      // el estado o localStorage (sin costos ni ubicaciones de bodega).
      toPublicProducts(cached).forEach((p) => {
         if (p.id) map.set(p.id, p);
      });
      deletedIds.forEach(id => map.delete(id));
      toPublicProducts(updated).forEach((p) => {
         if (p.id) map.set(p.id, p);
      });

      return Array.from(map.values()).sort((a, b) => {
         const getTs = (val: any) => {
            if (!val) return 0;
            if (typeof val === 'object' && typeof val.toMillis === 'function') return val.toMillis();
            if (typeof val === 'object' && typeof val.seconds === 'number') return val.seconds * 1000;
            return Number(val) || 0;
         };
         return getTs(b.createdAt) - getTs(a.createdAt);
      });
   }, []);

   // Efecto 1: Carga inicial
   useEffect(() => {
      let cancelled = false;
      (async () => {
         try {
            const serverVersion = await getCatalogVersion(true);
            const localVersion = readPublicCatalogVersion();
            const cachedProducts = readPublicCatalogCache();

            if (serverVersion > localVersion || cachedProducts.length === 0) {
               let finalProducts: Product[] = [];

               if (localVersion > 0 && cachedProducts.length > 0) {
                  try {
                     const { updated, deletedIds } = await fetchProductsDelta(localVersion);
                     finalProducts = mergeProducts(cachedProducts, updated, deletedIds);
                  } catch (err) {
                     console.warn('Delta falló, forzando recarga total:', err);
                     finalProducts = await fetchPublicProducts({ fromServer: true });
                  }
               } else {
                  finalProducts = await fetchPublicProducts({ fromServer: true });
               }

               if (!cancelled) {
                  const safeProducts = toPublicProducts(finalProducts);
                  setProducts(safeProducts);
                  writePublicCatalogCache(safeProducts);
                  writePublicCatalogVersion(serverVersion);
               }
            } else if (!cancelled) {
               setProducts(cachedProducts);
               // Reescribe la caché ya proyectada: limpia campos sensibles
               // que hayan quedado de versiones anteriores.
               writePublicCatalogCache(cachedProducts);
            }
         } catch (e) {
            console.warn('Error en sync inicial, usando caché local', e);
            const cached = readPublicCatalogCache();
            if (cached.length > 0 && !cancelled) {
               setProducts(cached);
               writePublicCatalogCache(cached);
            }
         } finally {
            if (!cancelled) setIsLoadingProducts(false);
         }
      })();
      return () => { cancelled = true; };
   }, [mergeProducts]);

   // Efecto 2: Escucha en vivo
   useEffect(() => {
      let lastKnownVersion = readPublicCatalogVersion();

      const unsub = subscribeToCatalogVersion(async (newVersion) => {
         if (newVersion > lastKnownVersion) {
            const localVersion = lastKnownVersion; // Guardamos la versión anterior real
            lastKnownVersion = newVersion;

            const cachedProducts = readPublicCatalogCache();

            if (cachedProducts.length > 0) {
               try {
                  const { updated, deletedIds } = await fetchProductsDelta(localVersion);
                  const newProducts = mergeProducts(cachedProducts, updated, deletedIds);
                  setProducts(newProducts);
                  writePublicCatalogCache(newProducts);
                  writePublicCatalogVersion(newVersion);
               } catch (err) {
                  console.warn('Error en Delta Sync, forzando recarga completa', err);
                  const data = await fetchPublicProducts({ fromServer: true });
                  setProducts(data);
                  writePublicCatalogCache(data);
                  writePublicCatalogVersion(newVersion);
               }
            }
         }
      });
      return () => unsub();
   }, [mergeProducts]);

   // Efecto 3: Red de seguridad (Polling cada 3 min o al volver a la pestaña)
   useEffect(() => {
      if (typeof document === 'undefined') return;

      const checkVersionOnFocus = async () => {
         if (document.visibilityState === 'visible') {
            try {
               const serverVersion = await getCatalogVersion(true);
               const localVersion = readPublicCatalogVersion();

               if (serverVersion > localVersion) {
                  console.log('🔄 Actualización detectada al volver a la pestaña...');
                  const data = await fetchPublicProducts({ fromServer: true });
                  setProducts(data);
                  writePublicCatalogCache(data);
                  writePublicCatalogVersion(serverVersion);
               }
            } catch (e) {
               console.warn('Error verificando versión:', e);
            }
         }
      };

      document.addEventListener('visibilitychange', checkVersionOnFocus);
      const interval = setInterval(checkVersionOnFocus, 3 * 60 * 1000); // 3 minutos

      return () => {
         document.removeEventListener('visibilitychange', checkVersionOnFocus);
         clearInterval(interval);
      };
   }, []);

   const forceRefresh = async () => {
      setIsLoadingProducts(true);
      try {
         const serverVersion = await getCatalogVersion(true);
         const data = await fetchPublicProducts({ fromServer: true });
         setProducts(data);
         writePublicCatalogCache(data);
         writePublicCatalogVersion(serverVersion);
      } catch (e) {
         console.error(e);
      } finally {
         setIsLoadingProducts(false);
      }
   };

   const { categories, brands, colors, sizes } = useMemo(() => {
      const rawCategories: string[] = Array.from(
         new Set(products.map((p) => String(p.category || '')).filter(Boolean))
      );

      const PRIORITY_CATEGORIES = [
         'Camisas',
         'Franelillas',
         'Shorts',
         'Camisas AAA',
         'Franelillas AAA',
         'Zapatos Top',
         'Zapatos AAA',
      ];

      const otherCategories = rawCategories
         .filter((c) => c !== 'all' && !PRIORITY_CATEGORIES.includes(c))
         .sort((a, b) => a.localeCompare(b, 'es'));

      return {
         categories: [...PRIORITY_CATEGORIES, ...otherCategories, 'all'],
         brands: Array.from(new Set(products.map((p) => p.brand).filter(Boolean))),
         colors: Array.from(new Set(products.flatMap((p) => (p.variants || []).map((v) => v.color)).filter(Boolean))),
         sizes: Array.from(new Set(products.flatMap((p) => (p.variants || []).flatMap((v) => (v.sizes || []).map((s) => s.size))).filter(Boolean))),
      };
   }, [products]);

   const filteredProducts = useMemo(() => filterProducts(products, filters), [products, filters]);

   const totalPages = Math.ceil(filteredProducts.length / ITEMS_PER_PAGE) || 1;
   const paginatedProducts = useMemo(() => {
      const start = (currentPage - 1) * ITEMS_PER_PAGE;
      return filteredProducts.slice(start, start + ITEMS_PER_PAGE);
   }, [filteredProducts, currentPage]);

   useEffect(() => {
      setCurrentPage(1);
   }, [filters]);

   const activeFiltersCount = (filters.brand ? 1 : 0) + (filters.color ? 1 : 0) + (filters.size ? 1 : 0) + (filters.category !== 'all' ? 1 : 0);
   const handleResetFilters = () => {
      // 👈 Al resetear, podrías dejarlo en 'Camisas' o en 'all'. Lo dejamos en 'all' para que vean todo.
      setFilters({ query: '', category: 'all', brand: '', color: '', size: '', status: 'all' });
      setCurrentPage(1);
   };

   const handleCategoryChange = (cat: string) => {
      setFilters((prev) => ({
         ...prev,
         category: cat,
         brand: '',
         color: '',
         size: '',
         status: 'all',
      }));
      setCurrentPage(1);
   };

   const openDetail = useCallback((p: Product) => {
      setDetailProduct(p);
      setSelectedImageIndex(0);
      setQuantity(1);
      setDetailZoomUri(null);
      const firstVariant = p.variants?.[0];
      if (firstVariant) {
         setSelectedColor(firstVariant.color);
         const firstAvailableSize = firstVariant.sizes?.find((s) => Number(s.stock) > 0)?.size || '';
         setSelectedSize(firstAvailableSize);
      } else {
         setSelectedColor('');
         setSelectedSize('');
      }
   }, []);

   const handleZoomImage = useCallback((uri: string, name: string) => {
      setDetailZoomUri(uri);
   }, []);

   // 👈 CAMBIO 2: Contador de cantidad visual
   const totalCartQuantity = useMemo(() => {
      return cart.reduce((sum, item) => sum + item.quantity, 0);
   }, [cart]);

   // 👈 CAMBIO 3: Contador de piezas para precio al mayor (Conjuntos = 2)
   const wholesalePiecesCount = useMemo(
      () =>
         countWholesalePieces(
            cart.map((item) => ({ product: item.product, quantity: item.quantity }))
         ),
      [cart]
   );

   const isGlobalWholesale = isWholesaleQuantity(wholesalePiecesCount);

   const getMaxAddable = useCallback((product: Product, color: string, size: string): number => {
      const variant = product.variants?.find((v) => v.color === color);
      const sizeObj = variant?.sizes?.find((s) => s.size === size);
      const stock = Number(sizeObj?.stock) || 0;
      const productKey = product.id || product.code;
      const inCart = cart
         .filter((i) => (i.product.id || i.product.code) === productKey && i.color === color && i.size === size)
         .reduce((sum, i) => sum + i.quantity, 0);
      return Math.max(0, stock - inCart);
   }, [cart]);

   const addToCart = (product: Product) => {
      if (!selectedColor || !selectedSize) return;

      const maxAddable = getMaxAddable(product, selectedColor, selectedSize);
      const toAdd = Math.min(quantity, maxAddable);
      if (toAdd <= 0) return;

      const cartId = `${product.id || product.code}-${selectedColor}-${selectedSize}`;
      setCart((prev) => {
         const existingIndex = prev.findIndex((i) => i.cartId === cartId);
         if (existingIndex > -1) {
            const updated = [...prev];
            updated[existingIndex] = {
               ...updated[existingIndex],
               quantity: updated[existingIndex].quantity + toAdd,
            };
            return updated;
         }
         return [...prev, {
            cartId,
            product,
            color: selectedColor,
            size: selectedSize,
            quantity: toAdd,
         }];
      });

      setDetailProduct(null);
      setIsCartModalOpen(true);
   };

   const removeFromCart = (cartId: string) => {
      setCart((prev) => prev.filter((i) => i.cartId !== cartId));
   };

   const updateCartQuantity = (cartId: string, delta: number) => {
      setCart((prev) =>
         prev.map((item) => {
            if (item.cartId !== cartId) return item;
            const variant = item.product.variants?.find((v) => v.color === item.color);
            const sizeObj = variant?.sizes?.find((s) => s.size === item.size);
            const stock = Number(sizeObj?.stock) || 0;
            const newQty = Math.max(1, Math.min(stock, item.quantity + delta));
            return { ...item, quantity: newQty };
         })
      );
   };

   const sendWhatsAppCheckout = () => {
      if (cart.length === 0) return;

      const calcUnitUSD = (product: Product) =>
         resolveProductPrices(product, isGlobalWholesale).unitPriceUSD;

      const calcUnitBS = (product: Product) =>
         resolveProductPrices(product, isGlobalWholesale).unitPriceBS;

      const totalUSD = cart.reduce((sum, item) => sum + calcUnitUSD(item.product) * item.quantity, 0);
      const totalBS = cart.reduce((sum, item) => sum + calcUnitBS(item.product) * item.quantity, 0);

      let text = `¡Hola! JDSTORE 🛍️ Me interesa:\n\n`;
      cart.forEach((item, index) => {
         const unitUSD = calcUnitUSD(item.product);
         const unitBS = calcUnitBS(item.product);
         const lineUSD = unitUSD * item.quantity;
         const lineBS = unitBS * item.quantity;

         text += `${index + 1}. *${item.product.brand} ${item.product.name}*\n`;
         text += `   SKU: ${item.product.code} · ${item.color} · ${item.size} · x${item.quantity}\n`;
         text += `   💵 $${lineUSD.toFixed(2)} USD\n`;
         if (lineBS > 0) {
            text += `   💶 €${lineBS.toFixed(2)} (pago en Bs)\n`;
         }
         text += `\n`;
      });
      // 👈 Mostramos en el WhatsApp si se aplicó el mayor por conjuntos
      text += `📦 Total: ${totalCartQuantity} ${totalCartQuantity === 1 ? 'artículo' : 'artículos'} ${isGlobalWholesale ? `(${wholesalePiecesCount} eq. mayor)` : ''}\n`;
      text += `💵 $${totalUSD.toFixed(2)} USD\n`;
      if (totalBS > 0) {
         text += `💶 €${totalBS.toFixed(2)} (pago en Bs)\n`;
      }
      text += `\n¡Gracias!`;

      const encoded = encodeURIComponent(text);
      const url = `https://wa.me/?text=${encoded}`;
      void openExternalLink(url);
   };

   const { width } = useWindowDimensions();
   const mobile = width < 600;
   const wide = width >= 800;
   const PAD = mobile ? 16 : 28;
   const GAP = mobile ? 12 : 20;
   const inner = Math.min(width, MAX) - PAD * 2;
   const cols = inner >= 1100 ? 5 : inner >= 800 ? 4 : inner >= 560 ? 3 : 2;
   const cardW = Math.floor((inner - GAP * (cols - 1)) / cols);

   const filterAnim = useEnter(isFilterModalOpen, mobile);
   const detailAnim = useEnter(!!detailProduct, mobile);
   const cartAnim = useEnter(isCartModalOpen, mobile);

   const heroPics = useMemo(() => products.filter((p) => p.images?.[0]).slice(0, 3), [products]);
   const reveal = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
   const played = useRef(false);
   useEffect(() => {
      if (heroPics.length === 0 || played.current) return;
      played.current = true;
      if (reduced()) {
         reveal.forEach((v) => v.setValue(1));
         return;
      }
      Animated.stagger(90, reveal.map((v) => Animated.timing(v, { toValue: 1, duration: 520, easing: ease, useNativeDriver: nd }))).start();
   }, [heroPics.length]);

   const categoryChips = categories.map((cat) => (
      <Chip
         key={cat}
         label={getCategoryDisplayLabel(cat)}
         active={filters.category === cat}
         onPress={() => handleCategoryChange(cat)}
      />
   ));

   const n = filteredProducts.length;
   const titleSize = wide ? styles.titleLg : mobile ? styles.titleSm : styles.titleMd;

   const header = (
      <View>
         <View style={styles.hero}>
            <GalaxyBackground />
            <View style={[styles.inner, wide ? styles.heroWide : styles.heroCol, { paddingHorizontal: PAD }]}>
               <View style={wide ? { flex: 1, paddingRight: 24 } : undefined}>
                  <View style={styles.countPill}>
                     <Text style={styles.countText}>{n} {n === 1 ? 'modelo' : 'modelos'}</Text>
                  </View>
                  <Text style={[styles.title, titleSize]}>JD STORE</Text>
                  <Text style={styles.heroSubtitle}>Sportswear Store</Text>
                  <Text style={styles.heroSub}>Descubre nuestros modelos disponibles</Text>
               </View>

               {heroPics.length > 0 && (
                  <View style={[styles.prints, wide && styles.printsWide]}>
                     {heroPics.map((p, i) => (
                        <Animated.View
                           key={p.id || p.code}
                           style={{
                              flex: 1,
                              marginTop: wide ? [0, 36, 12][i] : [0, 14, 6][i],
                              opacity: reveal[i],
                              transform: [{ translateY: reveal[i].interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) }],
                           }}
                        >
                           <View style={styles.printBack} />
                           <Pressable onPress={() => p.images?.[0] && setDetailZoomUri(p.images[0])} style={({ pressed }) => [styles.printPhoto, pressed && styles.pressedCard]}>
                              <Cover uri={p.images?.[0]} name={p.name} bg={GRAY[700]} fg={GRAY[600]} style={styles.printImg} />
                           </Pressable>
                        </Animated.View>
                     ))}
                  </View>
               )}
            </View>
            <View style={styles.slant} />
         </View>

         <View style={[styles.inner, styles.filters, { paddingHorizontal: PAD }]}>
            <View style={styles.searchRow}>
               <View style={[styles.searchBar, searchFocused && styles.searchFocused]}>
                  <Search size={18} color={GRAY[500]} />
                  <TextInput
                     style={styles.searchInput}
                     placeholder="Buscar por modelo, marca o código"
                     placeholderTextColor={GRAY[400]}
                     value={filters.query}
                     onChangeText={(text) => setFilters((prev) => ({ ...prev, query: text }))}
                     onFocus={() => setSearchFocused(true)}
                     onBlur={() => setSearchFocused(false)}
                  />
                  {filters.query ? (
                     <Pressable onPress={() => setFilters((prev) => ({ ...prev, query: '' }))}>
                        <X size={18} color={GRAY[400]} />
                     </Pressable>
                  ) : null}
               </View>

               <Pressable style={({ pressed }) => [styles.filterBtn, pressed && styles.pressed]} onPress={() => setIsFilterModalOpen(true)}>
                  <SlidersHorizontal size={16} color="#FFFFFF" />
                  {!mobile && <Text style={styles.filterBtnText}>Filtros</Text>}
                  {activeFiltersCount > 0 && (
                     <View style={styles.filterBadge}>
                        <Text style={styles.filterBadgeText}>{activeFiltersCount}</Text>
                     </View>
                  )}
               </Pressable>
            </View>

            {mobile ? (
               <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
                  {categoryChips}
               </ScrollView>
            ) : (
               <View style={styles.wrap}>{categoryChips}</View>
            )}

            {activeFiltersCount > 0 && (
               <View style={styles.activeFiltersRow}>
                  <Text style={styles.activeFiltersLabel}>Filtros activos</Text>

                  {filters.brand ? (
                     <ActiveChip onPress={() => setFilters((prev) => ({ ...prev, brand: '' }))}>
                        <Tag size={12} color="#FFFFFF" />
                        <Text style={styles.activeChipText}>{filters.brand}</Text>
                     </ActiveChip>
                  ) : null}

                  {filters.color ? (
                     <ActiveChip onPress={() => setFilters((prev) => ({ ...prev, color: '' }))}>
                        <View style={[styles.smallDot, { backgroundColor: getColorHex(filters.color) }]} />
                        <Text style={styles.activeChipText}>{filters.color}</Text>
                     </ActiveChip>
                  ) : null}

                  {filters.size ? (
                     <ActiveChip onPress={() => setFilters((prev) => ({ ...prev, size: '' }))}>
                        <Text style={styles.activeChipText}>Talla {filters.size}</Text>
                     </ActiveChip>
                  ) : null}

                  <Pressable onPress={handleResetFilters} style={styles.resetBtn}>
                     <RotateCcw size={12} color={GRAY[500]} />
                     <Text style={styles.resetText}>Limpiar</Text>
                  </Pressable>
               </View>
            )}
         </View>
      </View>
   );

   const renderDetail = (p: Product) => {
      const currentImageUri = p.images?.[selectedImageIndex];
      const retailPrices = resolveProductPrices(p, false);
      const wholesalePrices = resolveProductPrices(p, true);
      const retailPrice = retailPrices.retailUSD;
      const wholesalePrice = wholesalePrices.unitPriceUSD;
      const bolivarRetail = retailPrices.unitPriceBS;
      const bolivarWholesale = wholesalePrices.unitPriceBS;

      const activeVariant = p.variants?.find((v) => v.color === selectedColor) || p.variants?.[0];
      const selectedSizeObj = activeVariant?.sizes?.find((s) => s.size === selectedSize);
      const availableStock = Number(selectedSizeObj?.stock) || 0;
      const maxAddable = getMaxAddable(p, selectedColor, selectedSize);
      const isOutOfStock = availableStock === 0;
      const isAtMax = maxAddable === 0;
      const canAdd = !!selectedColor && !!selectedSize && !isOutOfStock && !isAtMax;
      const displayQty = Math.max(1, Math.min(quantity, Math.max(1, maxAddable)));

      // El umbral es global: carrito + esta selección, con Conjuntos = 2 piezas.
      const projectedPieces =
         wholesalePiecesCount + displayQty * getPieceMultiplier(p);
      const isWholesale = isWholesaleQuantity(projectedPieces);
      const activePrices = resolveProductPrices(p, isWholesale);
      const activeUnitPrice = activePrices.unitPriceUSD;
      const activeRefUnitPrice = activePrices.unitPriceBS;

      const handleQtyDelta = (delta: number) => {
         setQuantity((q) => {
            const base = Math.max(1, Math.min(q, Math.max(1, maxAddable)));
            const next = base + delta;
            if (next < 1) return 1;
            if (maxAddable > 0 && next > maxAddable) return maxAddable;
            return next;
         });
      };

      const handleQuickSet = (n: number) => {
         setQuantity(Math.max(1, Math.min(n, maxAddable)));
      };

      const handleColorChange = (color: string) => {
         setSelectedColor(color);
         const variant = p.variants?.find((v) => v.color === color);
         const firstAvail = variant?.sizes?.find((s) => Number(s.stock) > 0)?.size || '';
         setSelectedSize(firstAvail);
         setQuantity(1);
      };

      const handleSizeChange = (size: string) => {
         setSelectedSize(size);
         setQuantity(1);
      };

      const gallery = (
         <View style={{ position: 'relative' }}>
            <Pressable onPress={() => currentImageUri && setDetailZoomUri(currentImageUri)}>
               <Cover uri={currentImageUri} name={p.name} bg={GRAY[100]} fg={GRAY[300]} style={wide ? styles.mainImgWide : styles.mainImg} />
               <Pressable
                  style={styles.zoomButtonFloat}
                  onPress={() => currentImageUri && setDetailZoomUri(currentImageUri)}
               >
                  <ZoomIn size={18} color="#FFFFFF" />
               </Pressable>
            </Pressable>
            {p.images && p.images.length > 1 && (
               <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.thumbs}>
                  {p.images.map((img, idx) => (
                     <Pressable key={idx} onPress={() => setSelectedImageIndex(idx)} style={[styles.thumb, selectedImageIndex === idx && styles.thumbActive]}>
                        <Image source={{ uri: img }} style={{ width: '100%', height: '100%' }} />
                     </Pressable>
                  ))}
               </ScrollView>
            )}
         </View>
      );

      const info = (
         <View style={{ padding: 24 }}>
            <View style={styles.detailHeaderRow}>
               <Text style={styles.detailBrand}>{p.brand}</Text>
               <View style={styles.codeBadge}>
                  <Text style={styles.codeBadgeText}>CÓDIGO #{p.code}</Text>
               </View>
            </View>

            <Text style={styles.detailName}>{p.name}</Text>

            <View style={styles.divider} />

            <Text style={styles.sectionTitle}>Selecciona un color</Text>
            <View style={[styles.wrap, { marginTop: 10, marginBottom: 18 }]}>
               {(p.variants || []).map((v) => {
                  const isSel = selectedColor === v.color;
                  const hasAnyStock = (v.sizes || []).some((s) => Number(s.stock) > 0);
                  return (
                     <Pressable
                        key={v.color}
                        onPress={() => handleColorChange(v.color)}
                        style={[styles.colorChipOption, isSel && styles.colorChipOptionActive, !hasAnyStock && { opacity: 0.5 }]}
                     >
                        <View style={[styles.swatch, { backgroundColor: getColorHex(v.color) }]} />
                        <Text style={[styles.colorChipText, isSel && styles.colorChipTextActive]}>{v.color}</Text>
                     </Pressable>
                  );
               })}
            </View>

            <Text style={styles.sectionTitle}>Tallas Disponibles</Text>
            <View style={{ marginTop: 10, marginBottom: 18, gap: 8 }}>
               {activeVariant?.sizes?.map((s) => {
                  const stockNum = Number(s.stock) || 0;
                  const available = stockNum > 0;
                  const isSel = selectedSize === s.size;
                  return (
                     <Pressable
                        key={s.size}
                        disabled={!available}
                        onPress={() => handleSizeChange(s.size)}
                        style={[
                           styles.sizeRowOption,
                           !available && styles.sizeRowOptionDisabled,
                           isSel && styles.sizeRowOptionActive,
                        ]}
                     >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                           <View style={[styles.sizeRadioIndicator, isSel && styles.sizeRadioIndicatorActive]}>
                              {isSel && <Check size={10} color={GRAY[900]} strokeWidth={3} />}
                           </View>
                           <Text style={[styles.sizeRowText, !available && styles.sizeRowTextOff, isSel && styles.sizeRowTextActive]}>
                              Talla {s.size}
                           </Text>
                        </View>
                        <Text style={[styles.sizeRowStock, !available && styles.sizeRowTextOff, isSel && styles.sizeRowStockActive]}>
                           {available ? `${stockNum} ${stockNum === 1 ? 'disponible' : 'disponibles'}` : 'Agotado'}
                        </Text>
                     </Pressable>
                  );
               })}
            </View>

            <Text style={styles.sectionTitle}>Cantidad</Text>
            <View style={styles.quantityContainer}>
               <Pressable
                  style={[styles.qtyBtn, (displayQty <= 1 || maxAddable === 0) && { opacity: 0.4 }]}
                  onPress={() => handleQtyDelta(-1)}
                  disabled={displayQty <= 1 || maxAddable === 0}
               >
                  <Minus size={16} color={GRAY[800]} />
               </Pressable>
               <Text style={styles.qtyText}>{displayQty}</Text>
               <Pressable
                  style={[styles.qtyBtn, (displayQty >= maxAddable || maxAddable === 0) && { opacity: 0.4 }]}
                  onPress={() => handleQtyDelta(1)}
                  disabled={displayQty >= maxAddable || maxAddable === 0}
               >
                  <Plus size={16} color={GRAY[800]} />
               </Pressable>
               <Pressable
                  style={[styles.qtyQuickBtnWholesale, maxAddable < WHOLESALE_THRESHOLD && { opacity: 0.4 }]}
                  onPress={() => handleQuickSet(WHOLESALE_THRESHOLD)}
                  disabled={maxAddable < WHOLESALE_THRESHOLD}
               >
                  <Text style={styles.qtyQuickTextWholesale}>{WHOLESALE_THRESHOLD} (Al Mayor)</Text>
               </Pressable>
            </View>

            {maxAddable > 0 && (
               <Text style={styles.stockLimitHint}>
                  Máx. agregable: {maxAddable} {maxAddable === 1 ? 'unidad' : 'unidades'}
               </Text>
            )}

            {!isWholesale && wholesalePiecesCount + displayQty * getPieceMultiplier(p) > 0 && (
               <Text style={styles.wholesaleHint}>
                  {Math.max(
                     0,
                     WHOLESALE_THRESHOLD - (wholesalePiecesCount + displayQty * getPieceMultiplier(p))
                  )}{' '}
                  pieza(s) más para precio al mayor (Conjuntos cuentan x2)
               </Text>
            )}

            <View style={styles.dualPricesCleanRowBottom}>
               <View style={styles.priceColumnClean}>
                  <Text style={styles.columnHeaderTitleBlack}>USD ($)</Text>
                  <View style={styles.columnPriceRow}>
                     <Text style={styles.columnLabel}>Detal:</Text>
                     <Text style={styles.columnVal}>${retailPrice.toFixed(2)}</Text>
                  </View>
                  <View style={styles.columnPriceRow}>
                     <Text style={styles.columnLabel}>Mayor:</Text>
                     <Text style={styles.columnValWholesale}>${wholesalePrice.toFixed(2)}</Text>
                  </View>
                  {!wholesalePrices.hasWholesalePrice && (
                     <Text style={styles.priceNotConfigured}>Sin precio mayor: detal</Text>
                  )}
               </View>

               <View style={styles.cleanVerticalDivider} />

               <View style={styles.priceColumnClean}>
                  <Text style={styles.columnHeaderTitleBlack}>BOLIVARES (REF €)</Text>
                  <View style={styles.columnPriceRow}>
                     <Text style={styles.columnLabelRef}>Detal:</Text>
                     {bolivarRetail > 0 ? (
                        <Text style={styles.columnValRef}>{bolivarRetail.toFixed(2)}€</Text>
                     ) : (
                        <Text style={styles.priceNotConfigured}>No configurado</Text>
                     )}
                  </View>
                  <View style={styles.columnPriceRow}>
                     <Text style={styles.columnLabelRef}>Mayor:</Text>
                     {bolivarWholesale > 0 ? (
                        <Text style={styles.columnValRefWholesale}>{bolivarWholesale.toFixed(2)}€</Text>
                     ) : (
                        <Text style={styles.priceNotConfigured}>No configurado</Text>
                     )}
                  </View>
               </View>
            </View>

            <View style={styles.totalPreviewRow}>
               <Text style={styles.totalPreviewLabel}>Total estimado:</Text>
               <Text style={styles.totalPreviewValue}>
                  ${(activeUnitPrice * displayQty).toFixed(2)}
                  {activeRefUnitPrice > 0 ? `  (${activeRefUnitPrice.toFixed(2)}€)` : ''}
               </Text>
            </View>
         </View>
      );

      const footer = (
         <View style={styles.detailFooter}>
            <Pressable
               style={({ pressed }) => [styles.waMain, pressed && styles.pressed, !canAdd && { opacity: 0.5 }]}
               disabled={!canAdd}
               onPress={() => addToCart(p)}
            >
               <ShoppingCart size={20} color="#FFFFFF" />
               <Text style={styles.waMainText}>
                  {isOutOfStock
                     ? 'Agotado'
                     : isAtMax
                        ? 'Stock máximo en carrito'
                        : 'Agregar al Carrito'}
               </Text>
            </Pressable>
         </View>
      );

      return wide ? (
         <View style={{ flexDirection: 'row', flex: 1 }}>
            <View style={{ width: '48%' }}>{gallery}</View>
            <View style={{ flex: 1, backgroundColor: '#FFFFFF', display: 'flex', flexDirection: 'column' }}>
               <ScrollView style={{ flex: 1 }}>{info}</ScrollView>
               {footer}
            </View>
         </View>
      ) : (
         <>
            <ScrollView style={{ backgroundColor: '#FFFFFF' }}>
               {gallery}
               {info}
            </ScrollView>
            {footer}
         </>
      );
   };

   return (
      <View style={styles.container}>
         <View style={styles.bar}>
            <View style={[styles.inner, styles.barRow, { paddingHorizontal: PAD }]}>
               <View style={styles.brandGroup}>
                  <View style={styles.logoContainerLarge}>
                     {(logoUri || !logoFailed) ? (
                        <Image
                           source={logoUri ? { uri: logoUri } : DEFAULT_LOGO}
                           style={styles.barLogoImg}
                           resizeMode="cover"
                           onError={() => setLogoFailed(true)}
                        />
                     ) : (
                        <View style={styles.logoPlaceholder}>
                           <ShoppingBag size={28} color="#FFFFFF" />
                        </View>
                     )}
                  </View>
                  <Text style={styles.barTitle} numberOfLines={1}>CATALOGO</Text>
               </View>

               <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Pressable
                     style={({ pressed }) => [styles.cartBarBtn, pressed && styles.pressed]}
                     onPress={forceRefresh}
                  >
                     <RefreshCw size={18} color="#FFFFFF" />
                  </Pressable>

                  <Pressable
                     style={({ pressed }) => [styles.cartBarBtn, pressed && styles.pressed]}
                     onPress={() => setIsCartModalOpen(true)}
                  >
                     <ShoppingCart size={18} color="#FFFFFF" />
                     {cart.length > 0 && (
                        <View style={styles.cartCountBadge}>
                           <Text style={styles.cartCountBadgeText}>
                              {totalCartQuantity}
                           </Text>
                        </View>
                     )}
                  </Pressable>

                  <Pressable
                     style={({ pressed }) => [styles.staffBtn, pressed && styles.pressed]}
                     onPress={onOpenStaffAccess}
                     accessibilityLabel="Acceso al Personal"
                  >
                     <Lock size={13} color="#FFFFFF" />
                     <Text style={styles.staffText}>Personal</Text>
                  </Pressable>
               </View>
            </View>
         </View>

         {isLoadingProducts && products.length === 0 ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 60 }}>
               <ActivityIndicator size="large" color={GRAY[800]} />
               <Text style={{ marginTop: 14, fontSize: 14, color: GRAY[500], fontWeight: '600' }}>
                  Cargando catálogo…
               </Text>
            </View>
         ) : (
            <FlatList
               key={cols}
               data={paginatedProducts}
               keyExtractor={(item) => item.id || item.code}
               numColumns={cols}
               columnWrapperStyle={{ gap: GAP, marginBottom: GAP * 2, paddingHorizontal: PAD, width: '100%', maxWidth: MAX, alignSelf: 'center' }}
               contentContainerStyle={{ paddingBottom: 56 }}
               renderItem={({ item }) => <ProductCard item={item} width={cardW} compact={mobile} onOpen={openDetail} onZoom={handleZoomImage} />}
               ListHeaderComponent={header}
               ListFooterComponent={
                  totalPages > 1 ? (
                     <View style={[styles.inner, styles.paginationContainer, { paddingHorizontal: PAD }]}>
                        <Pressable
                           style={[styles.pageBtn, currentPage === 1 && styles.pageBtnDisabled]}
                           disabled={currentPage === 1}
                           onPress={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                        >
                           <ChevronLeft size={18} color={currentPage === 1 ? GRAY[300] : GRAY[800]} />
                           <Text style={[styles.pageBtnText, currentPage === 1 && { color: GRAY[300] }]}>Anterior</Text>
                        </Pressable>

                        <Text style={styles.pageIndicator}>
                           Página {currentPage} de {totalPages}
                        </Text>

                        <Pressable
                           style={[styles.pageBtn, currentPage === totalPages && styles.pageBtnDisabled]}
                           disabled={currentPage === totalPages}
                           onPress={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                        >
                           <Text style={[styles.pageBtnText, currentPage === totalPages && { color: GRAY[300] }]}>Siguiente</Text>
                           <ChevronRight size={18} color={currentPage === totalPages ? GRAY[300] : GRAY[800]} />
                        </Pressable>
                     </View>
                  ) : undefined
               }
               ListEmptyComponent={
                  <View style={styles.emptyBox}>
                     <Text style={styles.emptyTitle}>No se encontraron prendas</Text>
                     <Text style={styles.emptySub}>Prueba cambiando los filtros de marca, color o talla.</Text>
                     {activeFiltersCount > 0 && (
                        <Pressable style={({ pressed }) => [styles.emptyBtn, pressed && styles.pressed]} onPress={handleResetFilters}>
                           <Text style={styles.waMainText}>Restablecer filtros</Text>
                        </Pressable>
                     )}
                  </View>
               }
               initialNumToRender={20}
               maxToRenderPerBatch={20}
               windowSize={7}
               removeClippedSubviews
               keyboardShouldPersistTaps="handled"
            />
         )}

         {/* MODAL DE FILTROS */}
         <Modal visible={isFilterModalOpen} transparent animationType="fade">
            <View style={[styles.overlay, mobile && styles.overlaySheet]}>
               <Pressable style={StyleSheet.absoluteFill} onPress={() => setIsFilterModalOpen(false)} />
               <Animated.View style={[styles.filterCard, mobile && styles.sheetCard, filterAnim]}>
                  <View style={styles.modalHeader}>
                     <Text style={styles.modalTitle}>Filtros</Text>
                     <Pressable onPress={() => setIsFilterModalOpen(false)}>
                        <X size={22} color="#FFFFFF" />
                     </Pressable>
                  </View>

                  <ScrollView style={{ padding: 20 }}>
                     <Text style={styles.sectionTitleModal}>Marcas</Text>
                     <View style={styles.wrap}>
                        {brands.map((b) => (
                           <Chip
                              key={b}
                              label={b}
                              active={filters.brand === b}
                              left={<BrandLogoItem brandName={b} isSelected={filters.brand === b} />}
                              onPress={() => setFilters((p) => ({ ...p, brand: b }))}
                           />
                        ))}
                        <Chip
                           label="Todas"
                           active={!filters.brand}
                           left={<Tag size={14} color={!filters.brand ? '#FFFFFF' : GRAY[400]} />}
                           onPress={() => setFilters((p) => ({ ...p, brand: '' }))}
                        />
                     </View>

                     <Text style={styles.sectionTitleModal}>Colores disponibles</Text>
                     <View style={styles.wrap}>
                        {colors.map((c) => (
                           <Chip
                              key={c}
                              label={c}
                              active={filters.color === c}
                              left={<View style={[styles.swatch, { backgroundColor: getColorHex(c) }]} />}
                              onPress={() => setFilters((p) => ({ ...p, color: c }))}
                           />
                        ))}
                        <Chip label="Todos" active={!filters.color} onPress={() => setFilters((p) => ({ ...p, color: '' }))} />
                     </View>

                     <Text style={styles.sectionTitleModal}>Talla disponible</Text>
                     <View style={styles.wrap}>
                        {sizes.map((s) => (
                           <Chip key={s} label={s} active={filters.size === s} onPress={() => setFilters((p) => ({ ...p, size: s }))} />
                        ))}
                        <Chip label="Todas" active={!filters.size} onPress={() => setFilters((p) => ({ ...p, size: '' }))} />
                     </View>
                  </ScrollView>

                  <View style={styles.filterFooter}>
                     <Pressable style={({ pressed }) => [styles.ghostBtn, pressed && styles.pressed]} onPress={handleResetFilters}>
                        <Text style={styles.ghostText}>Limpiar todo</Text>
                     </Pressable>
                     <Pressable style={({ pressed }) => [styles.mainBtn, pressed && styles.pressed]} onPress={() => setIsFilterModalOpen(false)}>
                        <Check size={16} color="#FFFFFF" />
                        <Text style={styles.waMainText}>Ver {n} resultados</Text>
                     </Pressable>
                  </View>
               </Animated.View>
            </View>
         </Modal>

         {/* MODAL FICHA DE PRODUCTO */}
         <Modal visible={!!detailProduct} transparent animationType="fade">
            <View style={[styles.overlay, mobile && styles.overlaySheet]}>
               <Pressable style={StyleSheet.absoluteFill} onPress={() => setDetailProduct(null)} />
               {detailProduct && (
                  <Animated.View style={[styles.detailCard, wide && { maxWidth: 940 }, mobile && styles.sheetCard, detailAnim]}>
                     <Pressable style={styles.closeBtn} onPress={() => setDetailProduct(null)}>
                        <X size={20} color="#FFFFFF" />
                     </Pressable>
                     {renderDetail(detailProduct)}
                  </Animated.View>
               )}
            </View>
         </Modal>

         {/* MODAL LIGHTBOX / ZOOM */}
         <Modal visible={!!detailZoomUri} transparent animationType="fade">
            <View style={styles.lightboxOverlay}>
               <Pressable style={styles.lightboxCloseBtn} onPress={() => setDetailZoomUri(null)}>
                  <X size={28} color="#FFFFFF" />
               </Pressable>
               {detailZoomUri && (
                  <Image source={{ uri: detailZoomUri }} style={styles.lightboxImage} resizeMode="contain" />
               )}
            </View>
         </Modal>

         {/* MODAL CARRITO */}
         <Modal visible={isCartModalOpen} transparent animationType="fade">
            <View style={[styles.overlay, mobile && styles.overlaySheet]}>
               <Pressable style={StyleSheet.absoluteFill} onPress={() => setIsCartModalOpen(false)} />
               <Animated.View style={[styles.filterCard, mobile && styles.sheetCard, cartAnim]}>
                  <View style={styles.modalHeader}>
                     <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <ShoppingCart size={22} color="#FFFFFF" />
                        <Text style={styles.modalTitle}>Tu Carrito ({totalCartQuantity} {totalCartQuantity === 1 ? 'artículo' : 'artículos'})</Text>
                     </View>
                     <Pressable onPress={() => setIsCartModalOpen(false)}>
                        <X size={22} color="#FFFFFF" />
                     </Pressable>
                  </View>

                  <ScrollView style={{ padding: 20, maxHeight: 400 }}>
                     {cart.length === 0 ? (
                        <View style={{ alignItems: 'center', paddingVertical: 32 }}>
                           <ShoppingCart size={48} color={GRAY[300]} />
                           <Text style={[styles.emptyTitle, { fontSize: 20, marginTop: 12 }]}>Tu carrito está vacío</Text>
                           <Text style={styles.emptySub}>Selecciona prendas y añádelas desde los detalles.</Text>
                        </View>
                     ) : (
                        <View style={{ gap: 12 }}>
                           {cart.map((item) => {
                              const linePrices = resolveProductPrices(item.product, isGlobalWholesale);
                              const itemUnitPrice = linePrices.unitPriceUSD;
                              const itemBolivarUnit = linePrices.unitPriceBS;
                              const variant = item.product.variants?.find((v) => v.color === item.color);
                              const sizeObj = variant?.sizes?.find((s) => s.size === item.size);
                              const stock = Number(sizeObj?.stock) || 0;
                              const canIncrease = item.quantity < stock;
                              const isConjunto = getPieceMultiplier(item.product) === 2;

                              return (
                                 <View key={item.cartId} style={styles.cartItemRow}>
                                    <Image source={{ uri: item.product.images?.[0] }} style={styles.cartItemImg} />
                                    <View style={{ flex: 1, marginLeft: 12 }}>
                                       <Text style={styles.cartItemBrand}>{item.product.brand}</Text>
                                       <Text style={styles.cartItemName} numberOfLines={2}>
                                          <Text style={styles.cartItemCode}>[{item.product.code}] </Text>
                                          {item.product.name}
                                       </Text>
                                       <Text style={styles.cartItemSpecs}>Color: {item.color} | Talla: {item.size}</Text>

                                       <View style={{ flexDirection: 'row', gap: 6, marginTop: 4, marginBottom: 6 }}>
                                          <View style={[styles.cartBadgeTag, { marginTop: 0, marginBottom: 0 }, isGlobalWholesale ? styles.cartBadgeWholesale : styles.cartBadgeRetail]}>
                                             <Text style={[styles.cartBadgeText, isGlobalWholesale && { color: '#047857' }]}>
                                                {isGlobalWholesale ? 'PRECIO AL MAYOR' : 'PRECIO AL DETAL'}
                                             </Text>
                                          </View>
                                          {isConjunto && (
                                             <View style={[styles.cartBadgeTag, { marginTop: 0, marginBottom: 0, backgroundColor: '#EEF2FF', borderWidth: 1, borderColor: '#C7D2FE' }]}>
                                                <Text style={[styles.cartBadgeText, { color: '#4338CA' }]}>2 PZAS</Text>
                                             </View>
                                          )}
                                       </View>

                                       <View style={styles.cartItemBottomRow}>
                                          <View style={styles.cartQtyControl}>
                                             <Pressable style={styles.cartQtyBtn} onPress={() => updateCartQuantity(item.cartId, -1)}>
                                                <Minus size={12} color={GRAY[800]} />
                                             </Pressable>
                                             <Text style={styles.cartQtyNumber}>{item.quantity}</Text>
                                             <Pressable
                                                style={[styles.cartQtyBtn, !canIncrease && { opacity: 0.35 }]}
                                                onPress={() => updateCartQuantity(item.cartId, 1)}
                                                disabled={!canIncrease}
                                             >
                                                <Plus size={12} color={GRAY[800]} />
                                             </Pressable>
                                          </View>
                                          <Text style={styles.cartItemPrice}>
                                             ${(itemUnitPrice * item.quantity).toFixed(2)}
                                             {itemBolivarUnit > 0
                                                ? ` (${(itemBolivarUnit * item.quantity).toFixed(2)}€)`
                                                : ''}
                                          </Text>
                                       </View>
                                    </View>
                                    <Pressable onPress={() => removeFromCart(item.cartId)} style={styles.cartDeleteBtn}>
                                       <Trash2 size={16} color={GRAY[500]} />
                                    </Pressable>
                                 </View>
                              );
                           })}
                        </View>
                     )}
                  </ScrollView>

                  {cart.length > 0 && (
                     <View style={styles.filterFooter}>
                        <Pressable style={({ pressed }) => [styles.ghostBtn, pressed && styles.pressed]} onPress={() => setCart([])}>
                           <Text style={styles.ghostText}>Vaciar carrito</Text>
                        </Pressable>
                        <Pressable style={({ pressed }) => [styles.mainBtn, pressed && styles.pressed]} onPress={sendWhatsAppCheckout}>
                           <MessageCircle size={18} color="#FFFFFF" />
                           <Text style={styles.waMainText}>Pedir por WhatsApp</Text>
                        </Pressable>
                     </View>
                  )}
               </Animated.View>
            </View>
         </Modal>
      </View>
   );
};

const modalBase = { width: '100%' as const, backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' as const };

const styles = StyleSheet.create({
   container: { flex: 1, backgroundColor: GRAY[100] },
   inner: { width: '100%', maxWidth: MAX, alignSelf: 'center' },
   pressed: { transform: [{ scale: 0.97 }], opacity: 0.9 },
   pressedCard: { transform: [{ scale: 0.98 }] },
   wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },

   bar: { backgroundColor: GRAY[900], paddingVertical: 12 },
   barRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
   brandGroup: { flexDirection: 'row', alignItems: 'center', gap: 14, flexShrink: 1 },

   logoContainerLarge: { width: 72, height: 72, borderRadius: 36, overflow: 'hidden', backgroundColor: GRAY[800], justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: GRAY[600] },
   barLogoImg: { width: '100%', height: '100%' },
   logoPlaceholder: { width: '100%', height: '100%', backgroundColor: GRAY[800], justifyContent: 'center', alignItems: 'center' },

   barTitle: { ...display, fontSize: 24, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.8, textTransform: 'uppercase', flexShrink: 1 },
   staffBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', borderRadius: 999 },
   staffText: { fontSize: 13, fontWeight: '600', color: '#FFFFFF' },

   cartBarBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: GRAY[800], justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: GRAY[600] },
   cartCountBadge: { position: 'absolute', top: -4, right: -4, backgroundColor: GRAY[600], minWidth: 18, height: 18, borderRadius: 9, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4 },
   cartCountBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },

   hero: { backgroundColor: GRAY[900], overflow: 'hidden', paddingTop: 32, paddingBottom: 64 },
   heroWide: { flexDirection: 'row', alignItems: 'center' },
   heroCol: { gap: 28 },
   countPill: { alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.1)', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, marginBottom: 14 },
   countText: { fontSize: 13, fontWeight: '700', color: GRAY[300] },
   title: { ...display, fontWeight: '800', color: '#FFFFFF', textTransform: 'uppercase' },

   heroSubtitle: { ...display, fontSize: 32, fontWeight: '700', color: 'rgba(255, 255, 255, 0.7)', textTransform: 'uppercase', letterSpacing: 1.2, marginTop: 6 },

   titleSm: { fontSize: 60, lineHeight: 56 },
   titleMd: { fontSize: 96, lineHeight: 88 },
   titleLg: { fontSize: 132, lineHeight: 118 },
   heroSub: { fontSize: 17, color: GRAY[300], marginTop: 14, maxWidth: 380 },
   prints: { flexDirection: 'row', gap: 16, paddingRight: 10, alignItems: 'flex-start' },
   printsWide: { width: '46%' },
   printBack: { position: 'absolute', top: 10, left: 10, right: -10, bottom: -10, backgroundColor: GRAY[700], borderRadius: 12 },
   printPhoto: { borderRadius: 12, overflow: 'hidden' },
   printImg: { width: '100%', aspectRatio: 3 / 4 },
   slant: { position: 'absolute', left: -30, right: -30, bottom: -34, height: 64, backgroundColor: GRAY[100], transform: [{ rotate: '-1.4deg' }] },

   filters: { gap: 14, marginBottom: 24 },
   searchRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },

   searchBar: { flex: 1, flexDirection: 'row', alignItems: 'center', height: 46, paddingHorizontal: 16, backgroundColor: '#FFFFFF', borderRadius: 8, borderWidth: 1, borderColor: GRAY[300] },
   searchFocused: { borderColor: GRAY[800] },
   searchInput: { flex: 1, fontSize: 15, color: GRAY[900], paddingLeft: 10, outlineStyle: 'none' } as any,

   filterBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 16, backgroundColor: GRAY[800], borderRadius: 8 },
   filterBtnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
   filterBadge: { minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, backgroundColor: GRAY[600], justifyContent: 'center', alignItems: 'center' },
   filterBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
   chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderWidth: 1, borderColor: GRAY[200], borderRadius: 999, backgroundColor: '#FFFFFF' },
   chipActive: { backgroundColor: GRAY[800], borderColor: GRAY[800] },
   chipText: { fontSize: 14, color: GRAY[900], fontWeight: '600' },
   chipTextActive: { color: '#FFFFFF', fontWeight: '700' },
   activeFiltersRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
   activeFiltersLabel: { fontSize: 13, color: GRAY[400], fontWeight: '600' },
   activeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: GRAY[800], borderRadius: 999 },
   activeChipText: { fontSize: 13, color: '#FFFFFF', fontWeight: '600' },
   resetBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
   resetText: { fontSize: 13, color: GRAY[500], fontWeight: '700' },
   smallDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' },

   cardContainer: { backgroundColor: 'transparent' },
   photo: { borderRadius: 12, overflow: 'hidden', backgroundColor: GRAY[100], position: 'relative' },
   cardImg: { width: '100%', aspectRatio: 4 / 5 },
   badge: { position: 'absolute', top: 10, left: 10, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6 },
   badgeText: { fontSize: 11, fontWeight: '800' },
   swatches: { position: 'absolute', left: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.85)', paddingHorizontal: 8, paddingVertical: 5, borderRadius: 999 },
   dot: { width: 11, height: 11, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(0,0,0,0.15)' },
   dotsMore: { fontSize: 10, color: GRAY[600], fontWeight: '700' },
   cardZoomBtn: { position: 'absolute', top: 10, right: 10, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 14, width: 28, height: 28, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
   meta: { paddingTop: 10, gap: 3 },
   cardBrand: { fontSize: 11, fontWeight: '800', color: GRAY[500], textTransform: 'uppercase', letterSpacing: 0.5 },
   cardName: { fontSize: 13, fontWeight: '700', color: GRAY[900], minHeight: 32 },
   cardNameMobile: { fontSize: 13, lineHeight: 16 },

   cardPricesStack: { marginTop: 6, gap: 3, paddingVertical: 2 },
   cardPriceRowLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
   cardPriceLabel: { fontSize: 10, fontWeight: '700', color: GRAY[500], textTransform: 'uppercase' },
   cardPriceLabelWholesale: { fontSize: 10, fontWeight: '700', color: '#059669', textTransform: 'uppercase' },
   cardPriceValue: { fontSize: 15, fontWeight: '800', color: GRAY[900] },
   cardPriceValueWholesale: { fontSize: 15, fontWeight: '800', color: '#047857' },

   sizes: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 6 },
   sizeBox: { minWidth: 24, height: 22, paddingHorizontal: 5, borderRadius: 4, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
   sizeBoxOk: { borderColor: GRAY[300], backgroundColor: '#FFFFFF' },
   sizeBoxOff: { borderColor: GRAY[200], backgroundColor: GRAY[100] },
   sizeBoxText: { fontSize: 10, fontWeight: '700', color: GRAY[800] },
   sizeOff: { color: GRAY[400], textDecorationLine: 'line-through', fontWeight: '500' },

   actionRow: { marginTop: 8 },
   detailsBtn: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 5, height: 34, backgroundColor: GRAY[700], borderRadius: 6 },
   detailsBtnText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },

   paginationContainer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 20, marginTop: 10 },
   pageBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: GRAY[200], borderRadius: 8, backgroundColor: '#FFFFFF' },
   pageBtnDisabled: { opacity: 0.4, borderColor: GRAY[200] },
   pageBtnText: { fontSize: 13, fontWeight: '700', color: GRAY[800] },
   pageIndicator: { fontSize: 13, fontWeight: '600', color: GRAY[500] },

   emptyBox: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24 },
   emptyTitle: { ...display, fontSize: 32, fontWeight: '800', color: GRAY[900], textTransform: 'uppercase' },
   emptySub: { fontSize: 14, color: GRAY[500], marginTop: 4, textAlign: 'center' },
   emptyBtn: { marginTop: 16, paddingVertical: 12, paddingHorizontal: 20, backgroundColor: GRAY[800], borderRadius: 8 },

   overlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.65)', justifyContent: 'center', alignItems: 'center', padding: 16 },
   overlaySheet: { justifyContent: 'flex-end', padding: 0 },
   sheetCard: { maxWidth: '100%', borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
   filterCard: { ...modalBase, maxWidth: 500, maxHeight: '88%' },
   modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16, backgroundColor: GRAY[900] },
   modalTitle: { ...display, fontSize: 28, fontWeight: '800', color: '#FFFFFF', textTransform: 'uppercase' },
   sectionTitleModal: { fontSize: 15, fontWeight: '800', color: GRAY[900], marginTop: 18, marginBottom: 10 },
   swatch: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: 'rgba(0,0,0,0.2)' },
   brandLogoImg: { width: 24, height: 24 },
   avatar: { width: 24, height: 24, borderRadius: 12, backgroundColor: GRAY[200], justifyContent: 'center', alignItems: 'center' },
   avatarText: { fontSize: 11, fontWeight: 'bold', color: GRAY[600] },
   filterFooter: { flexDirection: 'row', justifyContent: 'space-between', padding: 16, backgroundColor: GRAY[100] },
   ghostBtn: { paddingVertical: 12, paddingHorizontal: 16, borderWidth: 1, borderColor: GRAY[300], borderRadius: 8, backgroundColor: '#FFFFFF' },
   ghostText: { fontSize: 14, fontWeight: '700', color: GRAY[800] },
   mainBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 18, backgroundColor: GRAY[800], borderRadius: 8 },
   waMainText: { fontSize: 15, fontWeight: '800', color: '#FFFFFF' },

   detailCard: { ...modalBase, maxWidth: 480, maxHeight: '92%', position: 'relative' },
   closeBtn: { position: 'absolute', top: 12, right: 12, zIndex: 10, backgroundColor: GRAY[900], borderRadius: 18, padding: 7 },
   mainImg: { width: '100%', height: 340, backgroundColor: GRAY[100] },
   mainImgWide: { width: '100%', aspectRatio: 4 / 5, backgroundColor: GRAY[100] },

   zoomButtonFloat: {
      position: 'absolute',
      bottom: 12,
      right: 12,
      backgroundColor: 'rgba(0, 0, 0, 0.75)',
      borderRadius: 22,
      padding: 12,
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.4)',
      zIndex: 5,
   },

   lightboxOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.94)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
   },
   lightboxCloseBtn: {
      position: 'absolute',
      top: 24,
      right: 24,
      zIndex: 1000,
      backgroundColor: 'rgba(255, 255, 255, 0.25)',
      borderRadius: 24,
      padding: 10,
   },
   lightboxImage: {
      width: '100%',
      height: '85%',
      maxWidth: 900,
   },

   thumbs: { padding: 12, gap: 8 },
   thumb: { width: 56, height: 56, borderRadius: 8, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent' },
   thumbActive: { borderColor: GRAY[900] },

   dualPricesCleanRowBottom: { flexDirection: 'row', alignItems: 'center', backgroundColor: GRAY[100], borderRadius: 8, padding: 10, marginTop: 14, marginBottom: 8 },
   priceColumnClean: { flex: 1, alignItems: 'center' },
   columnHeaderTitleBlack: { fontSize: 11, fontWeight: '800', color: GRAY[900], textTransform: 'uppercase', marginBottom: 4, textAlign: 'center' },
   columnPriceRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4, marginVertical: 1 },
   columnLabel: { fontSize: 11, fontWeight: '700', color: GRAY[600] },
   columnVal: { fontSize: 13, fontWeight: '800', color: GRAY[900] },
   columnValWholesale: { fontSize: 13, fontWeight: '800', color: GRAY[900] },
   columnLabelRef: { fontSize: 11, fontWeight: '700', color: GRAY[600] },
   columnValRef: { fontSize: 13, fontWeight: '800', color: GRAY[900] },
   columnValRefWholesale: { fontSize: 13, fontWeight: '800', color: GRAY[900] },
   cleanVerticalDivider: { width: 1, height: 42, backgroundColor: GRAY[900], marginHorizontal: 6 },

   totalPreviewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, backgroundColor: GRAY[100], padding: 10, borderRadius: 8 },
   totalPreviewLabel: { fontSize: 13, fontWeight: '700', color: GRAY[700] },
   totalPreviewValue: { fontSize: 15, fontWeight: '800', color: GRAY[900] },

   stockLimitHint: { fontSize: 11, fontWeight: '700', color: '#B45309', marginTop: 6, fontStyle: 'italic' },
   wholesaleHint: { fontSize: 10, fontWeight: '600', color: '#047857', marginTop: 4, fontStyle: 'italic' },
   priceNotConfigured: { fontSize: 9, fontWeight: '600', color: GRAY[400], fontStyle: 'italic', marginTop: 1 },

   detailHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
   detailBrand: { fontSize: 13, fontWeight: '800', color: GRAY[500], letterSpacing: 1, textTransform: 'uppercase' },
   codeBadge: { backgroundColor: GRAY[100], paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: GRAY[200] },
   codeBadgeText: { fontSize: 11, fontWeight: '700', color: GRAY[600] },
   detailName: { ...display, fontSize: 26, lineHeight: 26, fontWeight: '800', color: GRAY[900], textTransform: 'uppercase' },
   divider: { height: 1, backgroundColor: GRAY[200], marginVertical: 12 },
   sectionTitle: { fontSize: 12, fontWeight: '800', color: GRAY[800], letterSpacing: 0.3, textTransform: 'uppercase' },

   colorChipOption: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: GRAY[300], backgroundColor: '#FFFFFF' },
   colorChipOptionActive: { backgroundColor: GRAY[900], borderColor: GRAY[900] },
   colorChipText: { fontSize: 12, fontWeight: '700', color: GRAY[800] },
   colorChipTextActive: { color: '#FFFFFF' },

   sizeRowOption: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: GRAY[300],
      backgroundColor: '#FFFFFF',
   },
   sizeRowOptionDisabled: {
      backgroundColor: GRAY[100],
      borderColor: GRAY[200],
      opacity: 0.6,
   },
   sizeRowOptionActive: {
      backgroundColor: GRAY[900],
      borderColor: GRAY[900],
   },
   sizeRadioIndicator: {
      width: 16,
      height: 16,
      borderRadius: 8,
      borderWidth: 2,
      borderColor: GRAY[400],
      justifyContent: 'center',
      alignItems: 'center',
   },
   sizeRadioIndicatorActive: {
      borderColor: '#FFFFFF',
      backgroundColor: '#FFFFFF',
   },
   sizeRowText: {
      fontSize: 14,
      fontWeight: '800',
      color: GRAY[900],
   },
   sizeRowTextOff: {
      color: GRAY[400],
      textDecorationLine: 'line-through',
   },
   sizeRowTextActive: {
      color: '#FFFFFF',
   },
   sizeRowStock: {
      fontSize: 13,
      fontWeight: '700',
      color: GRAY[600],
   },
   sizeRowStockActive: {
      color: GRAY[200],
   },

   quantityContainer: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' },
   qtyBtn: { width: 32, height: 32, borderRadius: 6, borderWidth: 1, borderColor: GRAY[300], justifyContent: 'center', alignItems: 'center', backgroundColor: GRAY[100] },
   qtyText: { fontSize: 14, fontWeight: '800', color: GRAY[900], minWidth: 20, textAlign: 'center' },
   qtyQuickBtnWholesale: { paddingHorizontal: 10, height: 32, borderRadius: 6, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#10B981', justifyContent: 'center', alignItems: 'center' },
   qtyQuickTextWholesale: { fontSize: 11, fontWeight: '800', color: '#047857' },

   detailFooter: { padding: 14, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: GRAY[200] },
   waMain: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, height: 46, backgroundColor: GRAY[900], borderRadius: 8 },

   cartItemRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: GRAY[100], padding: 12, borderRadius: 10, borderWidth: 1, borderColor: GRAY[200] },
   cartItemImg: { width: 56, height: 56, borderRadius: 6, backgroundColor: '#FFFFFF' },
   cartItemBrand: { fontSize: 11, fontWeight: '800', color: GRAY[500], textTransform: 'uppercase' },
   cartItemName: { fontSize: 14, fontWeight: '700', color: GRAY[900] },
   cartItemCode: { fontSize: 12, fontWeight: '800', color: '#4338CA' },
   cartItemSpecs: { fontSize: 12, color: GRAY[600], marginTop: 2 },
   cartBadgeTag: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4, marginTop: 4, marginBottom: 6 },
   cartBadgeRetail: { backgroundColor: GRAY[200] },
   cartBadgeWholesale: { backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0' },
   cartBadgeText: { fontSize: 10, fontWeight: '800', color: GRAY[700] },
   cartItemBottomRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
   cartQtyControl: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: GRAY[300], borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
   cartQtyBtn: { width: 22, height: 22, justifyContent: 'center', alignItems: 'center' },
   cartQtyNumber: { fontSize: 13, fontWeight: '800', color: GRAY[900], minWidth: 16, textAlign: 'center' },
   cartItemPrice: { fontSize: 13, fontWeight: '800', color: GRAY[900] },
   cartDeleteBtn: { padding: 8 },
});
