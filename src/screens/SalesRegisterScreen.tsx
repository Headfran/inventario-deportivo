import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
   View, Text, ScrollView, Pressable, StyleSheet, TextInput,
   ActivityIndicator, Modal, useWindowDimensions, FlatList, Platform,
} from 'react-native';
import { Image } from 'expo-image';
import {
   ShoppingBag, Plus, Minus, CheckCircle2, CreditCard, Banknote, Smartphone,
   User, Phone, ChevronLeft, ChevronRight, X, QrCode, Pencil, Trash2, Crown,
   Coins, AlertCircle, Check, ChevronDown, ChevronUp, Settings,
   Percent, DollarSign, Tag, Euro, RefreshCw, Clock3,
} from 'lucide-react-native';
import { Product } from '../types/inventory';
import { Sale, SaleItem, PaymentMethod, Seller, PaymentSplit, SaleCombo } from '../types/sale';
import { createSeller, updateSeller, deleteSeller } from '../services/sellerService';
import { enqueuePendingSale, generateClientSaleId } from '../services/offlineSyncService';
import { createSale } from '../services/saleService';
import { showAlert, showConfirm } from '../utils/alert';
import { SaleReceiptModal } from '../components/SaleReceiptModal';
import { ProductSearchFilter } from '../components/ProductSearchFilter';
import { filterProducts, FilterOptions } from '../utils/productFilters';
import { Cover } from '../components/Cover';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { checkMultiComboEligibility } from '../services/comboService';
import { Combo, AppliedCombo } from '../types/combo';
import { ComboManagerModal } from '../components/ComboManagerModal';
import { ComboApplyModal } from '../components/ComboApplyModal';
import { MONO as T, display } from '../design';
import { useAuth } from '../context/AuthContext';
import {
   DEFAULT_RATES,
   RatesConfig,
   fetchVenezuelaRates,
   saveRates,
   subscribeToRates,
} from '../services/settingsService';
import {
   countWholesalePieces,
   isWholesaleQuantity,
   resolveProductPrices,
   roundMoney,
} from '../utils/pricingUtils';

const ITEMS_PER_PAGE = 10;
const P = ({ style, ...rest }: any) => (
   <Pressable {...rest} style={({ pressed }: any) => [style, pressed && styles.pressed]} />
);

const PAYMENT_OPTIONS = [
   { id: 'pago_movil', label: 'Pago Móvil', icon: Smartphone },
   { id: 'efectivo', label: 'Efectivo', icon: Banknote },
   { id: 'zelle', label: 'Zelle', icon: CreditCard },
   { id: 'binance', label: 'Binance', icon: QrCode },
] as const;

const getInitialRate = (which: 'eur' | 'usd'): number =>
   which === 'eur' ? DEFAULT_RATES.eurToBsRate : DEFAULT_RATES.usdToBsRate;

type DiscountType = 'none' | 'percent' | 'fixed' | 'eur';

const POS_DRAFT_KEY = 'jdstore.pos_draft.v1';

interface PosDraft {
   cart: SaleItem[];
   selectedSellerId: string;
   discountType: DiscountType;
   discountValue: string;
   paymentSplits: PaymentSplit[];
   customerName: string;
   customerPhone: string;
   notes: string;
   isFullBsPayment: boolean;
   appliedCombos: AppliedCombo[];
}

interface Props {
   isOnline?: boolean;
   onPendingChange?: () => void | Promise<number>;
   products: Product[];
   sellers: Seller[];
   combos: Combo[];
}

interface PricedItem extends SaleItem {
   bsRefUnit: number;
   bsRefTotal: number;
   bsActualTotal: number;
   isWholesalePrice: boolean;
}

export const SalesRegisterScreen: React.FC<Props> = ({ isOnline = true, onPendingChange, products, sellers, combos, }) => {
   const { width } = useWindowDimensions();
   const split = width >= 900;
   const [panel, setPanel] = useState<'catalog' | 'cart'>('catalog');

   const [filters, setFilters] = useState<FilterOptions>({
      query: '', category: 'all', brand: '', color: '', size: '', status: 'all',
   });
   const [currentPage, setCurrentPage] = useState(1);

   const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
   const [selectedColorIndex, setSelectedColorIndex] = useState<number>(0);
   const [selectedSize, setSelectedSize] = useState<string>('');

   const [cart, setCart] = useState<SaleItem[]>([]);
   const [selectedSeller, setSelectedSeller] = useState<Seller | null>(null);

   const [paymentSplits, setPaymentSplits] = useState<PaymentSplit[]>([]);
   const [eurToBsRate, setEurToBsRate] = useState<number>(() => getInitialRate('eur'));
   const [usdToBsRate, setUsdToBsRate] = useState<number>(() => getInitialRate('usd'));
   const [eurRateInput, setEurRateInput] = useState<string>(() => String(getInitialRate('eur')));
   const [usdRateInput, setUsdRateInput] = useState<string>(() => String(getInitialRate('usd')));

   const [isFullBsPayment, setIsFullBsPayment] = useState(false);

   const [showSplitModal, setShowSplitModal] = useState(false);
   const [newSplitMethod, setNewSplitMethod] = useState<PaymentMethod>('pago_movil');
   const [newSplitAmount, setNewSplitAmount] = useState('');
   const [newSplitRef, setNewSplitRef] = useState('');

   const [discountType, setDiscountType] = useState<DiscountType>('none');
   const [discountValue, setDiscountValue] = useState<string>('');
   const [showDiscountModal, setShowDiscountModal] = useState(false);

   const [customerName, setCustomerName] = useState('');
   const [customerPhone, setCustomerPhone] = useState('');
   const [notes, setNotes] = useState('');

   const [processing, setProcessing] = useState(false);
   const [lastCompletedSale, setLastCompletedSale] = useState<Sale | null>(null);

   const [showRatesModal, setShowRatesModal] = useState(false);
   const [ratesMeta, setRatesMeta] = useState<RatesConfig>(DEFAULT_RATES);
   const [fetchingRates, setFetchingRates] = useState(false);
   const [savingRates, setSavingRates] = useState(false);
   const [ratesFeedback, setRatesFeedback] = useState<string | null>(null);
   const ratesDirtyRef = useRef(false);
   const ratesModalOpenRef = useRef(false);
   const pendingRatesRef = useRef<RatesConfig | null>(null);
   const [showClientSection, setShowClientSection] = useState(false);

   const [viewerImage, setViewerImage] = useState<string | null>(null);
   const [sellerModalOpen, setSellerModalOpen] = useState(false);
   const [sellerModalMode, setSellerModalMode] = useState<'create' | 'edit'>('create');
   const [editingSeller, setEditingSeller] = useState<Seller | null>(null);
   const [sellerNameInput, setSellerNameInput] = useState('');
   const [savingSeller, setSavingSeller] = useState(false);

   const [appliedCombos, setAppliedCombos] = useState<AppliedCombo[]>([]);
   const [showComboManager, setShowComboManager] = useState(false);
   const [showComboApply, setShowComboApply] = useState(false);

   const insets = useSafeAreaInsets();
   const { appUser } = useAuth();

   const draftRestoredRef = useRef(false);
   const pendingSellerIdRef = useRef<string | null>(null);

   // Restaura el borrador del POS al montar (cambio de pestaña, recarga, etc.).
   useEffect(() => {
      if (draftRestoredRef.current) return;
      draftRestoredRef.current = true;

      try {
         if (typeof localStorage === 'undefined') return;
         const raw = localStorage.getItem(POS_DRAFT_KEY);
         if (!raw) return;
         const draft = JSON.parse(raw) as Partial<PosDraft>;

         if (Array.isArray(draft.cart)) setCart(draft.cart);
         if (Array.isArray(draft.paymentSplits)) setPaymentSplits(draft.paymentSplits);
         if (draft.discountType === 'percent' || draft.discountType === 'fixed' || draft.discountType === 'eur') {
            setDiscountType(draft.discountType);
         }
         if (typeof draft.discountValue === 'string') setDiscountValue(draft.discountValue);
         if (typeof draft.customerName === 'string') setCustomerName(draft.customerName);
         if (typeof draft.customerPhone === 'string') setCustomerPhone(draft.customerPhone);
         if (typeof draft.notes === 'string') setNotes(draft.notes);
         if (typeof draft.isFullBsPayment === 'boolean') setIsFullBsPayment(draft.isFullBsPayment);
         if (Array.isArray(draft.appliedCombos)) setAppliedCombos(draft.appliedCombos);
         if (draft.selectedSellerId) {
            pendingSellerIdRef.current = String(draft.selectedSellerId);
         }
      } catch (error) {
         console.warn('No se pudo restaurar el borrador del POS:', error);
      }
   }, []);

   useEffect(() => {
      if (!selectedSeller && sellers.length > 0) {
         const wantedId = pendingSellerIdRef.current;
         const wanted = wantedId ? sellers.find((seller) => seller.id === wantedId) : null;
         setSelectedSeller(wanted || sellers[0]);
         pendingSellerIdRef.current = null;
      }
   }, [sellers, selectedSeller]);

   // Persistencia automática del borrador activo.
   useEffect(() => {
      if (!draftRestoredRef.current) return;
      try {
         if (typeof localStorage === 'undefined') return;

         const hasDraft =
            cart.length > 0 ||
            paymentSplits.length > 0 ||
            discountType !== 'none' ||
            !!discountValue ||
            !!customerName.trim() ||
            !!customerPhone.trim() ||
            !!notes.trim();

         if (!hasDraft) {
            localStorage.removeItem(POS_DRAFT_KEY);
            return;
         }

         const draft: PosDraft = {
            cart,
            selectedSellerId: selectedSeller?.id || pendingSellerIdRef.current || '',
            discountType,
            discountValue,
            paymentSplits,
            customerName,
            customerPhone,
            notes,
            isFullBsPayment,
            appliedCombos,
         };
         localStorage.setItem(POS_DRAFT_KEY, JSON.stringify(draft));
      } catch (error) {
         console.warn('No se pudo guardar el borrador del POS:', error);
      }
   }, [
      cart,
      selectedSeller,
      discountType,
      discountValue,
      paymentSplits,
      customerName,
      customerPhone,
      notes,
      isFullBsPayment,
      appliedCombos,
   ]);

   // Mantiene el ref sincronizado para no pisar las tasas mientras el
   // operador las está editando en el modal.
   useEffect(() => {
      ratesModalOpenRef.current = showRatesModal;
   }, [showRatesModal]);

   // Tasa central en Firestore: todos los POS ven la misma tasa vigente.
   useEffect(() => {
      const unsubscribe = subscribeToRates((remote) => {
         if (!remote) return;
         setRatesMeta(remote);

         if (ratesModalOpenRef.current && ratesDirtyRef.current) {
            pendingRatesRef.current = remote;
            return;
         }

         setEurToBsRate(remote.eurToBsRate);
         setUsdToBsRate(remote.usdToBsRate);
         setEurRateInput(String(remote.eurToBsRate));
         setUsdRateInput(String(remote.usdToBsRate));
         ratesDirtyRef.current = false;
      });
      return unsubscribe;
   }, []);

   useEffect(() => {
      if (cart.length === 0 && discountType !== 'none') {
         setDiscountType('none');
         setDiscountValue('');
      }
   }, [cart.length, discountType]);

   const handleFilterChange = useCallback((newFilters: FilterOptions) => {
      setFilters(newFilters);
      setCurrentPage(1);
   }, []);

   const availableCategories = useMemo(
      () => Array.from(
         new Set<string>([
            'Zapatos Top',
            'Zapatos AAA',
            ...products.map((p) => String(p.category || '')).filter(Boolean),
         ])
      ),
      [products]
   );
   const availableBrands = useMemo(
      () => Array.from(new Set(products.map((p) => p.brand).filter(Boolean))),
      [products]
   );
   const availableSizes = useMemo(
      () => Array.from(new Set(products.flatMap((p) => (p.variants || []).flatMap((v) => (v.sizes || []).map((s) => s.size))))),
      [products]
   );

   const filteredProducts = useMemo(() => filterProducts(products, filters), [products, filters]);
   const totalPages = useMemo(() => Math.max(1, Math.ceil(filteredProducts.length / ITEMS_PER_PAGE)), [filteredProducts.length]);
   const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
   const paginatedProducts = useMemo(
      () => filteredProducts.slice(startIndex, startIndex + ITEMS_PER_PAGE),
      [filteredProducts, startIndex]
   );

   // 👈 CAMBIO 1: cartCount ahora es el número real de ítems (para los badges visuales)
   const cartCount = cart.reduce((n, i) => n + i.quantity, 0);

   // 👈 CAMBIO 2: Piezas equivalentes con la regla unificada (Conjuntos = 2)
   const wholesalePiecesCount = useMemo(
      () =>
         countWholesalePieces(
            cart.map((item) => ({
               product: products.find((p) => (p.id || p.code) === item.productId) || null,
               quantity: item.quantity,
            }))
         ),
      [cart, products]
   );

   // 👈 CAMBIO 3: Umbral unificado de 6 piezas totales
   const isWholesale = isWholesaleQuantity(wholesalePiecesCount);

   // ==========================================
   // PRECIOS CALCULADOS POR ITEM
   // ==========================================
   const pricedCart: PricedItem[] = useMemo(() => {
      return cart.map((item) => {
         const product = products.find((p) => (p.id || p.code) === item.productId);
         const prices = resolveProductPrices(product, isWholesale, item.unitPrice);
         const bsRefTotal = roundMoney(prices.unitPriceBS * item.quantity);
         const bsActualTotal = roundMoney(bsRefTotal * eurToBsRate);

         return {
            ...item,
            unitPrice: prices.unitPriceUSD,
            totalPrice: roundMoney(prices.unitPriceUSD * item.quantity),
            bsRefUnit: prices.unitPriceBS,
            bsRefTotal,
            bsActualTotal,
            isWholesalePrice: prices.isWholesaleApplied,
         };
      });
   }, [cart, products, isWholesale, eurToBsRate]);

   // ==========================================
   // COMBOS
   // ==========================================
   const comboInfo = useMemo(() => {
      if (appliedCombos.length === 0) {
         return {
            allEligible: true,
            eligibleCount: 0,
            totalCount: 0,
            totalDiscount: 0,
            totalCombosUSD: 0,
            totalCombosBSRef: 0,
            consumedQuantities: {} as Record<string, number>,
            appliedResults: [] as any[],
            itemComboMap: {} as Record<string, string[]>,
         };
      }
      return checkMultiComboEligibility(cart, products, combos, appliedCombos);
   }, [appliedCombos, cart, products, combos]);

   const consumedByCombos = comboInfo.consumedQuantities || {};

   const itemsOutsideCombosUSD = useMemo(() => {
      return pricedCart.reduce((sum, item) => {
         const key = `${item.productId}_${item.color}_${item.size}`;
         const consumed = consumedByCombos[key] || 0;
         const remaining = Math.max(0, item.quantity - consumed);
         return sum + remaining * item.unitPrice;
      }, 0);
   }, [pricedCart, consumedByCombos]);

   const itemsOutsideCombosBSRef = useMemo(() => {
      return pricedCart.reduce((sum, item) => {
         const key = `${item.productId}_${item.color}_${item.size}`;
         const consumed = consumedByCombos[key] || 0;
         const remaining = Math.max(0, item.quantity - consumed);
         return sum + remaining * item.bsRefUnit;
      }, 0);
   }, [pricedCart, consumedByCombos]);

   const subtotalBeforeDiscountUSD = roundMoney(itemsOutsideCombosUSD + comboInfo.totalCombosUSD);
   const subtotalBeforeDiscountBSRef = roundMoney(itemsOutsideCombosBSRef + comboInfo.totalCombosBSRef);

   const explicitDiscountUSD = useMemo(() => {
      if (discountType === 'none') return 0;
      const val = parseFloat(discountValue);
      if (!Number.isFinite(val) || val <= 0) return 0;

      if (discountType === 'percent') {
         const pct = Math.min(100, val);
         return roundMoney((subtotalBeforeDiscountUSD * pct) / 100);
      }

      if (discountType === 'eur') {
         // Descuento directo en € (precio ref. Euro/Bs): se convierte a Bs
         // con la tasa EUR y de ahí a USD con la tasa USD.
         if (usdToBsRate <= 0) return 0;
         return roundMoney(
            Math.min(subtotalBeforeDiscountUSD, (val * eurToBsRate) / usdToBsRate)
         );
      }

      return roundMoney(Math.min(subtotalBeforeDiscountUSD, val));
   }, [discountType, discountValue, subtotalBeforeDiscountUSD, eurToBsRate, usdToBsRate]);

   const explicitDiscountBS = useMemo(() => {
      if (discountType === 'none') return 0;
      const val = parseFloat(discountValue);
      if (!Number.isFinite(val) || val <= 0) return 0;

      const subtotalBSBefore = roundMoney(subtotalBeforeDiscountBSRef * eurToBsRate);

      if (discountType === 'percent') {
         const pct = Math.min(100, val);
         return roundMoney((subtotalBSBefore * pct) / 100);
      }

      if (discountType === 'eur') {
         return roundMoney(Math.min(subtotalBSBefore, val * eurToBsRate));
      }

      return roundMoney(Math.min(subtotalBSBefore, val * usdToBsRate));
   }, [discountType, discountValue, subtotalBeforeDiscountBSRef, eurToBsRate, usdToBsRate]);

   const totalUSD = roundMoney(Math.max(0, subtotalBeforeDiscountUSD - explicitDiscountUSD));
   const totalBSExpected = roundMoney(
      Math.max(0, subtotalBeforeDiscountBSRef * eurToBsRate - explicitDiscountBS)
   );
   const totalBSRef = eurToBsRate > 0 ? roundMoney(totalBSExpected / eurToBsRate) : 0;
   const totalBSExpectedUSDEquiv = usdToBsRate > 0 ? roundMoney(totalBSExpected / usdToBsRate) : 0;

   const subtotalAllItems = useMemo(() => {
      if (isFullBsPayment) {
         if (usdToBsRate <= 0) return 0;
         return roundMoney(
            pricedCart.reduce(
               (s, i) => s + (i.bsRefTotal * eurToBsRate) / usdToBsRate,
               0
            )
         );
      }
      return roundMoney(pricedCart.reduce((s, i) => s + i.totalPrice, 0));
   }, [pricedCart, isFullBsPayment, eurToBsRate, usdToBsRate]);

   const finalTotalUSD = roundMoney(isFullBsPayment ? totalBSExpectedUSDEquiv : totalUSD);
   const discountAmount = roundMoney(Math.max(0, subtotalAllItems - finalTotalUSD));

   useEffect(() => {
      if (appliedCombos.length === 0) return;
      const valid = appliedCombos.filter((a) => combos.some((c) => c.id === a.comboId && c.isActive));
      if (valid.length !== appliedCombos.length) setAppliedCombos(valid);
   }, [combos, appliedCombos]);

   useEffect(() => {
      if (isFullBsPayment && cart.length === 0) {
         setIsFullBsPayment(false);
         return;
      }

      if (isFullBsPayment && totalBSExpected > 0) {
         setPaymentSplits([{
            id: `split_bs_full_${Date.now()}`,
            method: 'pago_movil',
            currency: 'BS',
            amount: totalBSExpected,
         }]);
      } else if (!isFullBsPayment) {
         setPaymentSplits((prev) => prev.filter((s) => !s.id.startsWith('split_bs_full_')));
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [isFullBsPayment, totalBSExpected, cart.length]);

   const paidUSD = roundMoney(
      paymentSplits.filter((s) => s.currency === 'USD').reduce((s, p) => s + p.amount, 0)
   );
   const paidBS = roundMoney(
      paymentSplits.filter((s) => s.currency === 'BS').reduce((s, p) => s + p.amount, 0)
   );
   const paidInUSDEquiv = roundMoney(paidUSD + (usdToBsRate > 0 ? paidBS / usdToBsRate : 0));

   const remainingInUSDEquiv = roundMoney(Math.max(0, totalUSD - paidInUSDEquiv));
   const overpaidUSD = roundMoney(Math.max(0, paidInUSDEquiv - totalUSD));

   const bsShortfall = isFullBsPayment ? roundMoney(Math.max(0, totalBSExpected - paidBS)) : 0;
   const bsOverpay = isFullBsPayment ? roundMoney(Math.max(0, paidBS - totalBSExpected)) : 0;

   const isCovered = isFullBsPayment ? bsShortfall <= 1 : remainingInUSDEquiv <= 0.01;
   const isFullyCovered = isCovered;

   const handleSelectProduct = (product: Product) => {
      setSelectedProduct(product);
      setSelectedColorIndex(0);
      const firstAvailableSize = product.variants?.[0]?.sizes?.find((s) => Number(s.stock) > 0)?.size || '';
      setSelectedSize(firstAvailableSize);
   };

   const handleAddToCart = () => {
      if (!selectedProduct || !selectedSize) {
         showAlert('Atención', 'Selecciona un color y una talla disponible.');
         return;
      }
      const currentVariant = selectedProduct.variants[selectedColorIndex];
      if (!currentVariant) return;

      const sizeObj = currentVariant.sizes?.find((s) => s.size === selectedSize);
      const availableStock = Number(sizeObj?.stock) || 0;
      if (availableStock <= 0) {
         showAlert('Agotado', 'Esta talla no tiene unidades en stock.');
         return;
      }

      const productId = selectedProduct.id || selectedProduct.code || 'unknown';
      const existingIndex = cart.findIndex(
         (item) =>
            item.productId === productId &&
            item.color?.toLowerCase() === currentVariant.color?.toLowerCase() &&
            item.size === selectedSize
      );

      if (existingIndex > -1) {
         if (cart[existingIndex].quantity + 1 > availableStock) {
            showAlert('Límite alcanzado', `Solo hay ${availableStock} unidades disponibles.`);
            return;
         }
         const updated = [...cart];
         updated[existingIndex] = {
            ...updated[existingIndex],
            productCode: selectedProduct.code || updated[existingIndex].productCode || 'S/N',
            quantity: updated[existingIndex].quantity + 1,
         };
         setCart(updated);
      } else {
         const newItem: SaleItem = {
            productId,
            brand: selectedProduct.brand || 'Genérico',
            name: selectedProduct.name,
            productCode: selectedProduct.code || 'S/N',
            color: currentVariant.color,
            size: selectedSize,
            quantity: 1,
            unitPrice: Number(selectedProduct.price) || 0,
            totalPrice: Number(selectedProduct.price) || 0,
            productImage: selectedProduct.images?.[0] || '',
         };
         setCart([...cart, newItem]);
      }
      setSelectedProduct(null);
   };

   const updateCartQuantity = (index: number, delta: number) => {
      const updated = [...cart];
      const item = updated[index];
      const origProduct = products.find((p) => (p.id || p.code) === item.productId);
      const variant = origProduct?.variants?.find((v) => v.color?.toLowerCase() === item.color?.toLowerCase());
      const sizeObj = variant?.sizes?.find((s) => s.size === item.size);
      const maxStock = Number(sizeObj?.stock) || 0;

      const newQty = item.quantity + delta;
      if (newQty <= 0) updated.splice(index, 1);
      else if (newQty > maxStock) {
         showAlert('Stock insuficiente', `Solo hay ${maxStock} unidades disponibles.`);
         return;
      } else updated[index] = { ...item, quantity: newQty };

      setCart(updated);
   };

   const removeFromCart = (index: number) => {
      const updated = [...cart];
      updated.splice(index, 1);
      setCart(updated);
   };

   const clearDraftStorage = () => {
      try {
         if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(POS_DRAFT_KEY);
         }
      } catch {
         /* almacenamiento no disponible */
      }
   };

   const resetCart = () => {
      clearDraftStorage();
      setCart([]);
      setPaymentSplits([]);
      setAppliedCombos([]);
      setIsFullBsPayment(false);
      setDiscountType('none');
      setDiscountValue('');
      setCustomerName('');
      setCustomerPhone('');
      setNotes('');
   };

   const handleClearCart = () => {
      if (cart.length === 0 && paymentSplits.length === 0) return;
      showConfirm(
         'Vaciar carrito',
         'Se descartará el borrador de esta venta (productos, pagos y descuentos). ¿Continuar?',
         () => resetCart()
      );
   };

   const openDiscountModal = () => {
      if (cart.length === 0) {
         showAlert('Carrito vacío', 'Agrega al menos una prenda antes de aplicar un descuento.');
         return;
      }
      setShowDiscountModal(true);
   };

   const clearDiscount = () => {
      setDiscountType('none');
      setDiscountValue('');
   };

   const applyDiscount = () => {
      const val = parseFloat(discountValue);
      if (!Number.isFinite(val) || val <= 0) {
         showAlert('Atención', 'Ingresa un valor válido mayor a 0.');
         return;
      }
      if (discountType === 'percent' && val > 100) {
         setDiscountValue('100');
         showAlert('Atención', 'El porcentaje máximo es 100%.');
         return;
      }
      setShowDiscountModal(false);
   };

   const applyRatesConfig = (rates: RatesConfig) => {
      setRatesMeta(rates);
      setEurToBsRate(rates.eurToBsRate);
      setUsdToBsRate(rates.usdToBsRate);
      setEurRateInput(String(rates.eurToBsRate));
      setUsdRateInput(String(rates.usdToBsRate));
   };

   const openRatesModal = () => {
      setEurRateInput(String(eurToBsRate));
      setUsdRateInput(String(usdToBsRate));
      setRatesFeedback(null);
      ratesDirtyRef.current = false;
      pendingRatesRef.current = null;
      setShowRatesModal(true);
   };

   const closeRatesModal = () => {
      // Si llegó una tasa remota mientras editábamos, se aplica al cerrar.
      const pending = pendingRatesRef.current;
      if (pending) {
         applyRatesConfig(pending);
         pendingRatesRef.current = null;
      } else {
         // Cancelar descarta ajustes/consultas no guardadas.
         setEurRateInput(String(ratesMeta.eurToBsRate));
         setUsdRateInput(String(ratesMeta.usdToBsRate));
         setEurToBsRate(ratesMeta.eurToBsRate);
         setUsdToBsRate(ratesMeta.usdToBsRate);
      }
      ratesDirtyRef.current = false;
      setRatesFeedback(null);
      setShowRatesModal(false);
   };

   const makeRateHandler = (
      setter: (n: number) => void,
      inputSetter: (s: string) => void,
   ) => (val: string) => {
      const clean = val.replace(/[^0-9.]/g, '');
      inputSetter(clean);
      ratesDirtyRef.current = true;
      setRatesFeedback(null);
      const parsed = parseFloat(clean);
      if (Number.isFinite(parsed) && parsed > 0) setter(parsed);
   };

   const handleEurRateChange = makeRateHandler(setEurToBsRate, setEurRateInput);
   const handleUsdRateChange = makeRateHandler(setUsdToBsRate, setUsdRateInput);

   const handleFetchRemoteRates = async () => {
      if (fetchingRates) return;
      setFetchingRates(true);
      setRatesFeedback(null);
      try {
         const remote = await fetchVenezuelaRates();
         if (remote.usdToBsRate !== undefined) {
            setUsdToBsRate(remote.usdToBsRate);
            setUsdRateInput(String(remote.usdToBsRate));
         }
         if (remote.eurToBsRate !== undefined) {
            setEurToBsRate(remote.eurToBsRate);
            setEurRateInput(String(remote.eurToBsRate));
         }
         ratesDirtyRef.current = true;

         const fetched: string[] = [];
         if (remote.usdToBsRate !== undefined) fetched.push(`USD ${remote.usdToBsRate}`);
         if (remote.eurToBsRate !== undefined) fetched.push(`EUR ${remote.eurToBsRate}`);
         setRatesFeedback(
            `Tasas consultadas: ${fetched.join(' · ')} Bs. ` +
            'Ajústalas si hace falta y pulsa "Guardar tasas" para publicarlas.'
         );

         if (remote.errors.length > 0) {
            showAlert(
               'Actualización parcial',
               `Se actualizaron las tasas disponibles, pero hubo errores:\n\n${remote.errors.join('\n')}`
            );
         }
      } catch (error: any) {
         showAlert(
            'No se pudo consultar la API',
            error?.message ||
            'Verifica tu conexión a internet. Si el navegador bloquea la petición por CORS, ingresa las tasas manualmente.'
         );
      } finally {
         setFetchingRates(false);
      }
   };

   const handleSaveRates = async () => {
      if (savingRates) return;
      const eur = parseFloat(eurRateInput);
      const usd = parseFloat(usdRateInput);

      if (!Number.isFinite(eur) || eur <= 0 || !Number.isFinite(usd) || usd <= 0) {
         showAlert('Tasas inválidas', 'Ingresa una tasa EUR y una tasa USD mayores a 0.');
         return;
      }

      setSavingRates(true);
      try {
         const updatedBy =
            appUser?.displayName || appUser?.email || appUser?.uid || 'Personal';
         const saved = await saveRates(
            { eurToBsRate: roundMoney(eur), usdToBsRate: roundMoney(usd) },
            updatedBy
         );
         applyRatesConfig(saved);
         ratesDirtyRef.current = false;
         pendingRatesRef.current = null;
         setRatesFeedback(null);
         setShowRatesModal(false);
         showAlert(
            'Tasas guardadas',
            'La tasa central fue publicada. Todos los vendedores conectados la usarán en tiempo real.'
         );
      } catch (error: any) {
         showAlert('Error al guardar', error?.message || 'No se pudieron guardar las tasas.');
      } finally {
         setSavingRates(false);
      }
   };

   const openSplitModal = () => {
      if (isFullBsPayment) {
         showAlert(
            'Pago en Bs activo',
            'Desactiva el modo "Pago Total en Bs" si quieres usar métodos mixtos.'
         );
         return;
      }
      setNewSplitMethod('pago_movil');
      setNewSplitAmount('');
      setNewSplitRef('');
      setShowSplitModal(true);
   };

   const closeSplitModal = () => {
      setShowSplitModal(false);
      setNewSplitAmount('');
      setNewSplitRef('');
   };

   const handleAddSplit = () => {
      const amount = parseFloat(newSplitAmount);
      if (!Number.isFinite(amount) || amount <= 0) {
         showAlert('Atención', 'Ingresa un monto válido mayor a 0.');
         return;
      }

      const currency: 'USD' | 'BS' = newSplitMethod === 'pago_movil' ? 'BS' : 'USD';

      const newSplit: PaymentSplit = {
         id: `split_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
         method: newSplitMethod,
         currency,
         amount: roundMoney(amount),
         ...(newSplitRef.trim() && { reference: newSplitRef.trim() }),
      };

      setPaymentSplits((prev) => [...prev, newSplit]);
      closeSplitModal();
   };

   const removeSplit = (id: string) => {
      setPaymentSplits((prev) => prev.filter((s) => s.id !== id));
   };

   const toggleFullBs = () => {
      if (!isFullBsPayment) {
         if (cart.length === 0) {
            showAlert('Carrito vacío', 'Agrega al menos una prenda antes de activar el pago en Bs.');
            return;
         }
         if (totalBSExpected <= 0) {
            showAlert(
               'Sin precios en Bs',
               'Configura los precios en Bs de los productos o la tasa EUR para usar esta opción.'
            );
            return;
         }
         if (paymentSplits.length > 0) {
            showConfirm(
               'Pago Total en Bs',
               'Se reemplazarán los pagos actuales por un único Pago Móvil en Bs por el monto exacto. ¿Continuar?',
               () => setIsFullBsPayment(true)
            );
            return;
         }
         setIsFullBsPayment(true);
      } else {
         setIsFullBsPayment(false);
      }
   };

   const openCreateSellerModal = () => {
      setSellerModalMode('create');
      setEditingSeller(null);
      setSellerNameInput('');
      setSavingSeller(false);
      setSellerModalOpen(true);
   };

   const openEditSellerModal = (seller: Seller) => {
      setSellerModalMode('edit');
      setEditingSeller(seller);
      setSellerNameInput(seller.name);
      setSavingSeller(false);
      setSellerModalOpen(true);
   };

   const closeSellerModal = () => {
      setSellerModalOpen(false);
      setEditingSeller(null);
      setSellerModalMode('create');
      setSellerNameInput('');
      setSavingSeller(false);
   };

   const handleSaveSeller = async () => {
      if (savingSeller) return;
      const trimmed = sellerNameInput.trim();
      if (!trimmed) {
         showAlert('Atención', 'El nombre del vendedor no puede estar vacío.');
         return;
      }

      try {
         setSavingSeller(true);
         if (sellerModalMode === 'edit' && editingSeller) {
            await updateSeller(editingSeller.id, trimmed);
            setSelectedSeller({ ...editingSeller, name: trimmed });
         } else {
            const newId = await createSeller(trimmed);
            setSelectedSeller({ id: newId, name: trimmed });
         }
         closeSellerModal();
      } catch {
         showAlert('Error', 'No se pudo guardar el vendedor.');
      } finally {
         setSavingSeller(false);
      }
   };

   const handleDeleteSeller = (seller: Seller) => {
      showConfirm(
         'Eliminar Vendedor',
         `¿Eliminar a "${seller.name}"? Las ventas ya registradas no se verán afectadas.`,
         async () => {
            try {
               await deleteSeller(seller.id);
               if (selectedSeller?.id === seller.id) setSelectedSeller(null);
            } catch {
               showAlert('Error', 'No se pudo eliminar el vendedor.');
            }
         }
      );
   };

   const handleCompleteSale = async () => {
      if (cart.length === 0) {
         showAlert('Carrito vacío', 'Agrega al menos una prenda antes de registrar la venta.');
         return;
      }
      if (!selectedSeller) {
         showAlert('Vendedor requerido', 'Selecciona el vendedor que realizó la venta.');
         return;
      }
      if (paymentSplits.length === 0) {
         showAlert('Sin pagos', 'Agrega al menos un método de pago antes de completar la venta.');
         return;
      }

      if (isFullBsPayment) {
         if (bsOverpay > 1) {
            showConfirm(
               'Cobro mayor al total en Bs',
               `Estás cobrando ${bsOverpay.toFixed(2)} Bs de más. El vuelto deberá entregarse al cliente. ¿Registrar la venta de todas formas?`,
               () => executeCompleteSale()
            );
            return;
         }
         if (bsShortfall > 1) {
            showConfirm(
               'Pago parcial en Bs',
               `Faltan ${bsShortfall.toFixed(2)} Bs. ¿Registrar la venta de todas formas?`,
               () => executeCompleteSale()
            );
            return;
         }
         executeCompleteSale();
         return;
      }

      if (overpaidUSD > 0.01) {
         showConfirm(
            'Cobro mayor al total',
            `Estás cobrando $${overpaidUSD.toFixed(2)} más de lo que suma el total. ` +
            `El vuelto deberá entregarse al cliente. ¿Registrar la venta de todas formas?`,
            () => executeCompleteSale()
         );
         return;
      }
      if (!isFullyCovered) {
         showConfirm(
            'Venta parcial',
            `Aún faltan $${remainingInUSDEquiv.toFixed(2)} equivalente en USD. ¿Registrar la venta de todas formas?`,
            () => executeCompleteSale()
         );
         return;
      }

      executeCompleteSale();
   };

   const executeCompleteSale = async () => {
      if (!selectedSeller) return;

      const clientSaleId = generateClientSaleId();
      const receiptNumber = `REC-${Math.floor(100000 + Math.random() * 900000)}`;
      const isOffline = !isOnline;

      const primaryMethod: PaymentMethod =
         paymentSplits.length === 1 ? paymentSplits[0].method :
            paymentSplits.length > 1 ? 'mixto' :
               'efectivo';

      const itemsPayload = pricedCart.map((item) => {
         const product = products.find((p) => (p.id || p.code) === item.productId);

         const effectiveUnitUSD = roundMoney(
            isFullBsPayment && usdToBsRate > 0
               ? (item.bsRefUnit * eurToBsRate) / usdToBsRate
               : item.unitPrice
         );

         return {
            productId: item.productId,
            brand: item.brand,
            name: item.name,
            productCode: item.productCode,
            color: item.color,
            size: item.size,
            quantity: item.quantity,
            unitPrice: roundMoney(item.unitPrice),
            totalPrice: roundMoney(item.totalPrice),
            effectiveUnitPriceUSD: effectiveUnitUSD,
            effectiveTotalUSD: roundMoney(effectiveUnitUSD * item.quantity),
            unitPriceBSRef: roundMoney(item.bsRefUnit),
            totalBSRef: roundMoney(item.bsRefTotal),
            purchasePrice: (product as any)?.purchasePrice,
         };
      });

      const normalizedSplits = paymentSplits.map((split) => ({
         ...split,
         amount: roundMoney(split.amount),
      }));

      // Vuelto explícito (M-02): si el cliente entregó más que el total.
      const changeAmountUSD = roundMoney(
         isFullBsPayment
            ? (usdToBsRate > 0 ? bsOverpay / usdToBsRate : 0)
            : overpaidUSD
      );
      const changeAmountBS = isFullBsPayment ? roundMoney(bsOverpay) : 0;

      const saleDataToSave: any = {
         receiptNumber,
         sellerId: selectedSeller.id,
         sellerName: selectedSeller.name,
         items: itemsPayload,
         subtotal: roundMoney(subtotalAllItems),
         discount: roundMoney(discountAmount),
         total: roundMoney(finalTotalUSD),
         totalCatalogUSD: roundMoney(subtotalBeforeDiscountUSD),
         paymentMethod: primaryMethod,
         paymentSplits: normalizedSplits,
         totalBS: roundMoney(totalBSExpected),
         totalBSRef: roundMoney(totalBSRef),
         eurToBsRate: roundMoney(eurToBsRate),
         usdToBsRate: roundMoney(usdToBsRate),
         isWholesale,
         isFullBsPayment,
         paidAmountUSD: roundMoney(paidInUSDEquiv),
         paidAmountBS: roundMoney(paidBS),
         ...(changeAmountUSD > 0.005 || changeAmountBS > 0.005
            ? {
                 changeAmount: changeAmountUSD,
                 changeAmountBS,
                 changeCurrency: isFullBsPayment ? 'BS' : 'USD',
              }
            : {}),
      };
      if (discountType !== 'none' && (explicitDiscountUSD > 0 || explicitDiscountBS > 0)) {
         saleDataToSave.explicitDiscountType = discountType;
         saleDataToSave.explicitDiscountValue = parseFloat(discountValue) || 0;
         saleDataToSave.explicitDiscountUSD = roundMoney(explicitDiscountUSD);
         saleDataToSave.explicitDiscountBS = roundMoney(explicitDiscountBS);
      }
      if (customerName.trim()) saleDataToSave.customerName = customerName.trim();
      if (customerPhone.trim()) saleDataToSave.customerPhone = customerPhone.trim();
      if (notes.trim()) saleDataToSave.notes = notes.trim();

      if (comboInfo.eligibleCount > 0) {
         const appliedList: SaleCombo[] = comboInfo.appliedResults
            .filter((r: any) => r.eligible)
            .map((r: any) => ({
               comboId: r.comboId,
               comboName: r.comboName,
               comboPrice: r.comboPrice,
               savedAmount: r.discount,
               itemKeys: Array.from(r.itemKeys),
            }));

         if (appliedList.length > 0) {
            saleDataToSave.appliedCombos = appliedList;
         }
      }

      setProcessing(true);

      const buildOfflineSale = () => ({
         id: clientSaleId,
         clientSaleId,
         status: 'pending' as const,
         ...saleDataToSave,
         createdAt: new Date().toISOString(),
      });

      const buildCompletedSale = (id: string) =>
         ({ id, ...saleDataToSave, createdAt: { toDate: () => new Date() } } as Sale);

      if (isOffline) {
         try {
            await enqueuePendingSale(buildOfflineSale() as any);
            onPendingChange?.();
            setLastCompletedSale(buildCompletedSale(clientSaleId));
            resetCart();
            if (!split) setPanel('catalog');
         } catch {
            showAlert('Error Offline', 'No se pudo guardar.');
         } finally {
            setProcessing(false);
         }
         return;
      }

      try {
         const saleId = await createSale(saleDataToSave, clientSaleId);
         setLastCompletedSale(buildCompletedSale(saleId));
         resetCart();
         if (!split) setPanel('catalog');
      } catch (error: any) {
         const code = error?.code || '';
         const msg = error?.message || String(error);

         const isNetworkError =
            code === 'unavailable' ||
            code === 'deadline-exceeded' ||
            code === 'network-request-failed' ||
            /network|offline|connection|timeout|fetch/i.test(msg);

         if (!isNetworkError) {
            console.warn('❌ createSale FALLÓ (no-red):', error);
            showAlert('No se pudo registrar la venta', msg);
            return;
         }

         console.warn('📡 Fallo de red. Encolando venta offline:', error);
         try {
            await enqueuePendingSale(buildOfflineSale() as any);
            onPendingChange?.();
            setLastCompletedSale(buildCompletedSale(clientSaleId));
            resetCart();
            if (!split) setPanel('catalog');
            showAlert(
               '📡 Venta Guardada en Cola',
               `Fallo de conexión. La venta #${receiptNumber} fue respaldada localmente.`
            );
         } catch {
            showAlert('Error en Venta', 'No se pudo completar la transacción.');
         }
      } finally {
         setProcessing(false);
      }
   };

   const renderProductItem = ({ item }: { item: Product }) => {
      const retail = Number(item.price || 0);
      const wholesale = Number((item as any).wholesalePrice || 0);
      const bsRetail = Number((item as any).bolivarPrice || 0);

      return (
         <P
            style={[styles.productCard, selectedProduct?.id === item.id && styles.productCardSelected]}
            onPress={() => handleSelectProduct(item)}
         >
            <Pressable onPress={() => item.images?.[0] && setViewerImage(item.images[0])}>
               <Cover uri={item.images?.[0]} name={item.name} bg={T.imgBg} fg={T.line} style={styles.productImg} />
            </Pressable>

            <View style={{ flex: 1, minWidth: 0 }}>
               <Text style={styles.productBrand} numberOfLines={1}>{item.brand}</Text>
               <Text style={styles.productName} numberOfLines={1}>{item.name}</Text>
               <Text style={styles.productCode}>SKU: {item.code}</Text>
            </View>

            <View style={styles.priceColumn}>
               <Text style={styles.productPrice}>${retail.toFixed(2)}</Text>
               {wholesale > 0 && (
                  <View style={styles.wholesalePriceRow}>
                     <Text style={styles.wholesalePriceText}>${wholesale.toFixed(2)}</Text>
                     <Text style={styles.wholesaleTag}>6+</Text>
                  </View>
               )}
               {bsRetail > 0 && (
                  <Text style={styles.bsRefSmall}>€{bsRetail.toFixed(2)}</Text>
               )}
            </View>
         </P>
      );
   };

   const discountActive =
      discountType !== 'none' && (explicitDiscountUSD > 0 || explicitDiscountBS > 0);

   const checkout = (
      <View style={styles.checkoutSection}>
         <View style={styles.sectionRow}>
            <Text style={styles.sectionMiniLabel}>Vendedor</Text>
            {selectedSeller && (
               <View style={{ flexDirection: 'row', gap: 4 }}>
                  <P style={styles.sellerMiniBtn} onPress={() => openEditSellerModal(selectedSeller)}>
                     <Pencil size={11} color={T.inkSoft} />
                  </P>
                  <P style={styles.sellerMiniBtnDanger} onPress={() => handleDeleteSeller(selectedSeller)}>
                     <Trash2 size={11} color="#DC2626" />
                  </P>
               </View>
            )}
         </View>
         <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: 12, flexGrow: 0 }}
            contentContainerStyle={{ gap: 6 }}
         >
            {sellers.map((s) => (
               <P
                  key={s.id}
                  style={[styles.chipSmall, selectedSeller?.id === s.id && styles.chipOn]}
                  onPress={() => setSelectedSeller(s)}
               >
                  <Text style={[styles.chipSmallText, selectedSeller?.id === s.id && styles.chipOnText]}>
                     {s.name}
                  </Text>
               </P>
            ))}
            <P style={[styles.chipSmall, styles.chipAdd]} onPress={openCreateSellerModal}>
               <Plus size={10} color={T.ink} />
               <Text style={[styles.chipSmallText, { color: T.ink }]}>Nuevo</Text>
            </P>
         </ScrollView>

         <P style={styles.ratesChip} onPress={openRatesModal}>
            <Coins size={13} color="#4338CA" />
            <View style={{ flex: 1, minWidth: 0 }}>
               <Text style={styles.ratesChipText}>
                  1 USD = {usdToBsRate} Bs · 1 EUR = {eurToBsRate} Bs
               </Text>
               <Text style={styles.ratesMetaText} numberOfLines={1}>
                  {ratesMeta.updatedAt > 0
                     ? `Actualizado ${new Date(ratesMeta.updatedAt).toLocaleString('es-VE')}${ratesMeta.updatedBy ? ` · ${ratesMeta.updatedBy}` : ''}`
                     : 'Tasa central sin configurar · valor por defecto'}
               </Text>
            </View>
            <Settings size={12} color="#4338CA" />
         </P>

         <P
            style={[styles.fullBsToggle, isFullBsPayment && styles.fullBsToggleActive]}
            onPress={toggleFullBs}
         >
            <Coins size={16} color={isFullBsPayment ? T.onSolid : '#4338CA'} />
            <View style={{ flex: 1 }}>
               <Text style={[styles.fullBsToggleTitle, isFullBsPayment && { color: T.onSolid }]}>
                  {isFullBsPayment ? 'Pago Total en Bs · ACTIVO' : 'Pago Total en Bolívares'}
               </Text>
               <Text style={[styles.fullBsToggleSub, isFullBsPayment && { color: 'rgba(255,255,255,0.7)' }]}>
                  {isFullBsPayment
                     ? `${totalBSExpected.toFixed(2)} Bs vía Pago Móvil`
                     : 'Actívalo si el cliente pagará todo en bolívares'}
               </Text>
            </View>
            {isFullBsPayment && <Check size={18} color={T.onSolid} />}
         </P>

         {comboInfo.eligibleCount > 0 && (
            <View style={styles.comboSection}>
               <View style={styles.comboSectionHeader}>
                  <Crown size={14} color="#7C3AED" />
                  <Text style={styles.comboSectionTitle}>
                     Combos Aplicados ({comboInfo.eligibleCount})
                  </Text>
                  <Text style={styles.comboSectionTotal}>
                     {isFullBsPayment
                        ? `${(comboInfo.totalCombosBSRef * eurToBsRate).toFixed(2)} Bs`
                        : `$${comboInfo.totalCombosUSD.toFixed(2)}`}
                  </Text>
               </View>

               {comboInfo.appliedResults
                  .filter((r: any) => r.eligible)
                  .map((r: any, idx: number) => (
                     <View key={`combo_${idx}_${r.comboId}`} style={styles.comboItemRow}>
                        <View style={styles.comboDot} />
                        <Text style={styles.comboItemName} numberOfLines={1}>
                           {r.comboName}
                        </Text>
                        <Text style={styles.comboItemAmount}>
                           {isFullBsPayment
                              ? `${(r.comboPriceBS * eurToBsRate).toFixed(2)} Bs`
                              : `$${r.comboPrice.toFixed(2)}`}
                        </Text>
                     </View>
                  ))}

               {!isFullBsPayment && comboInfo.totalCombosBSRef > 0 && (
                  <View style={styles.comboItemRow}>
                     <View style={{ width: 6 }} />
                     <Text style={[styles.comboItemName, { fontStyle: 'italic', color: T.inkMute }]}>
                        €{comboInfo.totalCombosBSRef.toFixed(2)} ref Bs
                     </Text>
                  </View>
               )}

               {isFullBsPayment && usdToBsRate > 0 && (
                  <View style={styles.comboItemRow}>
                     <View style={{ width: 6 }} />
                     <Text style={[styles.comboItemName, { fontStyle: 'italic', color: T.inkMute }]}>
                        ≈ ${((comboInfo.totalCombosBSRef * eurToBsRate) / usdToBsRate).toFixed(2)} USD
                     </Text>
                  </View>
               )}
            </View>
         )}

         <View style={[styles.sectionRow, { marginTop: 8 }]}>
            <Text style={styles.sectionMiniLabel}>Descuento</Text>
            <View style={{ flexDirection: 'row', gap: 4 }}>
               {discountActive ? (
                  <>
                     <P style={styles.addSplitBtn} onPress={openDiscountModal}>
                        <Pencil size={11} color={T.ink} />
                        <Text style={styles.addSplitText}>Editar</Text>
                     </P>
                     <P
                        style={styles.sellerMiniBtnDanger}
                        onPress={clearDiscount}
                        accessibilityLabel="Quitar descuento"
                     >
                        <Trash2 size={11} color="#DC2626" />
                     </P>
                  </>
               ) : (
                  <P style={styles.addSplitBtn} onPress={openDiscountModal}>
                     <Plus size={11} color={T.ink} />
                     <Text style={styles.addSplitText}>Aplicar</Text>
                  </P>
               )}
            </View>
         </View>

         {discountActive && (
            <View style={styles.discountActiveBox}>
               <View style={styles.discountActiveIconBox}>
                  {discountType === 'percent' ? (
                     <Percent size={14} color="#B45309" />
                  ) : discountType === 'eur' ? (
                     <Euro size={14} color="#B45309" />
                  ) : (
                     <DollarSign size={14} color="#B45309" />
                  )}
               </View>
               <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.discountActiveTitle} numberOfLines={1}>
                     {discountType === 'percent'
                        ? `Descuento ${discountValue}%`
                        : discountType === 'eur'
                           ? `Descuento €${discountValue} (ref. Euro/Bs)`
                           : `Descuento $${discountValue}`}
                  </Text>
                  <Text style={styles.discountActiveAmount}>
                     -${explicitDiscountUSD.toFixed(2)} USD
                     {explicitDiscountBS > 0 ? ` · -${explicitDiscountBS.toFixed(2)} Bs` : ''}
                     {discountType === 'eur' ? ` · -€${discountValue} ref` : ''}
                  </Text>
               </View>
            </View>
         )}

         <View style={[styles.sectionRow, { marginTop: 8 }]}>
            <Text style={styles.sectionMiniLabel}>Pagos ({paymentSplits.length})</Text>
            {!isFullBsPayment && (
               <P style={styles.addSplitBtn} onPress={openSplitModal}>
                  <Plus size={11} color={T.ink} />
                  <Text style={styles.addSplitText}>Agregar</Text>
               </P>
            )}
         </View>

         {paymentSplits.length === 0 ? (
            <Text style={styles.emptySplitsText}>Sin pagos registrados aún.</Text>
         ) : (
            <View style={styles.splitsList}>
               {paymentSplits.map((s) => {
                  const opt = PAYMENT_OPTIONS.find((o) => o.id === s.method);
                  const IconComp = opt?.icon || Banknote;
                  return (
                     <View key={s.id} style={styles.splitRow}>
                        <View style={styles.splitIconBox}>
                           <IconComp size={12} color={T.ink} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                           <Text style={styles.splitMethod} numberOfLines={1}>
                              {opt?.label || s.method} · {s.currency === 'USD' ? 'USD' : 'Bs'}
                           </Text>
                           {s.reference && (
                              <Text style={styles.splitRef} numberOfLines={1}>Ref: {s.reference}</Text>
                           )}
                        </View>
                        <Text style={styles.splitAmount}>
                           {s.currency === 'USD' ? `$${s.amount.toFixed(2)}` : `${s.amount.toFixed(2)} Bs`}
                        </Text>
                        {!s.id.startsWith('split_bs_full_') && (
                           <P style={styles.splitDeleteBtn} onPress={() => removeSplit(s.id)}>
                              <Trash2 size={11} color="#DC2626" />
                           </P>
                        )}
                     </View>
                  );
               })}
            </View>
         )}

         {paymentSplits.length > 0 && (
            <View
               style={[
                  styles.coverageBar,
                  isFullBsPayment
                     ? bsShortfall <= 1 && bsOverpay <= 1
                        ? styles.coverageBarOk
                        : styles.coverageBarWarn
                     : overpaidUSD > 0.01
                        ? styles.coverageBarOver
                        : isFullyCovered
                           ? styles.coverageBarOk
                           : styles.coverageBarWarn,
               ]}
            >
               {isFullBsPayment ? (
                  bsShortfall > 1 || bsOverpay > 1 ? (
                     <AlertCircle size={13} color="#B45309" />
                  ) : (
                     <Check size={13} color="#047857" />
                  )
               ) : overpaidUSD > 0.01 ? (
                  <AlertCircle size={13} color="#DC2626" />
               ) : isFullyCovered ? (
                  <Check size={13} color="#047857" />
               ) : (
                  <AlertCircle size={13} color="#B45309" />
               )}
               <Text
                  style={[
                     styles.coverageText,
                     isFullBsPayment
                        ? bsShortfall <= 1 && bsOverpay <= 1
                           ? { color: '#047857' }
                           : { color: '#B45309' }
                        : overpaidUSD > 0.01
                           ? { color: '#DC2626' }
                           : isFullyCovered
                              ? { color: '#047857' }
                              : { color: '#B45309' },
                  ]}
                  numberOfLines={1}
               >
                  {isFullBsPayment
                     ? bsOverpay > 1
                        ? `Cobras ${bsOverpay.toFixed(2)} Bs de más`
                        : bsShortfall > 1
                           ? `Faltan ${bsShortfall.toFixed(2)} Bs`
                           : `Cubierto · ${paidBS.toFixed(2)} Bs`
                     : overpaidUSD > 0.01
                        ? `Cobras $${overpaidUSD.toFixed(2)} de más · devuelve cambio`
                        : isFullyCovered
                           ? `Cubierto · $${paidUSD.toFixed(2)} + ${paidBS.toFixed(2)} Bs`
                           : `Falta $${remainingInUSDEquiv.toFixed(2)} · $${paidUSD.toFixed(2)} + ${paidBS.toFixed(2)} Bs`}
               </Text>
            </View>
         )}

         <P style={styles.accordionHeader} onPress={() => setShowClientSection(!showClientSection)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
               <User size={13} color={T.inkSoft} />
               <Text style={styles.accordionLabel}>
                  Cliente y notas
                  {(customerName || customerPhone || notes) && (
                     <Text style={styles.accordionDot}> ·</Text>
                  )}
               </Text>
            </View>
            {showClientSection ? (
               <ChevronUp size={14} color={T.inkMute} />
            ) : (
               <ChevronDown size={14} color={T.inkMute} />
            )}
         </P>

         {showClientSection && (
            <View style={{ paddingTop: 8, paddingBottom: 4 }}>
               <View style={styles.customerInputsRow}>
                  <View style={styles.inputWithIcon}>
                     <User size={14} color={T.inkMute} />
                     <TextInput
                        style={styles.smallInput}
                        placeholder="Nombre Cliente"
                        placeholderTextColor={T.inkMute}
                        value={customerName}
                        onChangeText={setCustomerName}
                     />
                  </View>
                  <View style={styles.inputWithIcon}>
                     <Phone size={14} color={T.inkMute} />
                     <TextInput
                        style={styles.smallInput}
                        placeholder="Teléfono"
                        placeholderTextColor={T.inkMute}
                        value={customerPhone}
                        onChangeText={setCustomerPhone}
                        keyboardType="phone-pad"
                     />
                  </View>
               </View>
               <View style={styles.customerInputsRow}>
                  <View style={styles.inputWithIcon}>
                     <TextInput
                        style={styles.smallInput}
                        placeholder="Notas de la venta (Opcional)"
                        placeholderTextColor={T.inkMute}
                        value={notes}
                        onChangeText={setNotes}
                     />
                  </View>
               </View>
            </View>
         )}
      </View>
   );

   const showCatalog = split || panel === 'catalog';
   const showCart = split || panel === 'cart';

   return (
      <View style={styles.container}>
         {!split && (
            <View style={styles.tabs}>
               <P style={[styles.tab, panel === 'catalog' && styles.tabOn]} onPress={() => setPanel('catalog')}>
                  <Text style={[styles.tabText, panel === 'catalog' && styles.tabTextOn]}>Catálogo</Text>
               </P>
               <P style={[styles.tab, panel === 'cart' && styles.tabOn]} onPress={() => setPanel('cart')}>
                  <ShoppingBag size={16} color={panel === 'cart' ? T.onSolid : T.inkSoft} />
                  <Text style={[styles.tabText, panel === 'cart' && styles.tabTextOn]}>Carrito</Text>
                  {cartCount > 0 && (
                     <View style={[styles.tabBadge, panel === 'cart' && { backgroundColor: T.onSolid }]}>
                        <Text style={[styles.tabBadgeText, panel === 'cart' && { color: T.ink }]}>{cartCount}</Text>
                     </View>
                  )}
               </P>
            </View>
         )}

         <View style={[styles.body, split && styles.bodySplit]}>
            {showCatalog && (
               <View style={[styles.leftPanel, split && styles.leftSplit]}>
                  <View style={styles.head}>
                     <Text style={styles.panelTitle}>Catálogo de Prendas</Text>
                  </View>

                  <View style={{ marginBottom: 8 }}>
                     <ProductSearchFilter
                        filters={filters}
                        onFilterChange={handleFilterChange}
                        availableCategories={availableCategories}
                        availableBrands={availableBrands}
                        availableSizes={availableSizes}
                     />
                  </View>

                  <View style={styles.catalogListWrapper}>
                     <FlatList
                        style={styles.productsScroll}
                        data={paginatedProducts}
                        keyExtractor={(item) => item.id || item.code || Math.random().toString()}
                        renderItem={renderProductItem}
                        contentContainerStyle={{ paddingBottom: 12, paddingRight: 4 }}
                        ListEmptyComponent={<Text style={styles.emptyCartText}>No se encontraron prendas.</Text>}
                        showsVerticalScrollIndicator={true}
                     />
                  </View>

                  {totalPages > 1 && (
                     <View style={styles.paginationBar}>
                        <P
                           style={[styles.pageNavBtn, currentPage === 1 && styles.pageNavDisabled]}
                           disabled={currentPage === 1}
                           onPress={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        >
                           <ChevronLeft size={18} color={T.ink} />
                           <Text style={styles.pageNavText}>Anterior</Text>
                        </P>
                        <Text style={styles.pageIndicator}>
                           <Text style={{ color: T.ink }}>{currentPage}</Text> / {totalPages}
                        </Text>
                        <P
                           style={[styles.pageNavBtn, currentPage === totalPages && styles.pageNavDisabled]}
                           disabled={currentPage === totalPages}
                           onPress={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        >
                           <Text style={styles.pageNavText}>Siguiente</Text>
                           <ChevronRight size={18} color={T.ink} />
                        </P>
                     </View>
                  )}

                  {selectedProduct && (
                     <View style={styles.selectionModal}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                           <Text style={styles.selectionTitle} numberOfLines={2}>
                              {selectedProduct.brand} - {selectedProduct.name}
                           </Text>
                           <P style={{ padding: 4 }} onPress={() => setSelectedProduct(null)}>
                              <X size={18} color={T.inkSoft} />
                           </P>
                        </View>

                        <Text style={styles.subLabel}>Color:</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10, flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
                           {(selectedProduct.variants || []).map((v, idx) => (
                              <P
                                 key={idx}
                                 style={[styles.chip, selectedColorIndex === idx && styles.chipOn]}
                                 onPress={() => {
                                    setSelectedColorIndex(idx);
                                    const firstStockSize = v.sizes?.find((s) => Number(s.stock) > 0)?.size || '';
                                    setSelectedSize(firstStockSize);
                                 }}
                              >
                                 <View style={[styles.swatch, { backgroundColor: (v as any).colorHex || '#000' }]} />
                                 <Text style={[styles.chipText, selectedColorIndex === idx && styles.chipOnText]}>{v.color}</Text>
                              </P>
                           ))}
                        </ScrollView>

                        <Text style={styles.subLabel}>Talla disponible:</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12, flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
                           {(selectedProduct.variants?.[selectedColorIndex]?.sizes || []).map((sObj) => {
                              const hasStock = Number(sObj.stock) > 0;
                              const isSelected = selectedSize === sObj.size;
                              return (
                                 <P
                                    key={sObj.size}
                                    disabled={!hasStock}
                                    style={[styles.chip, isSelected && styles.chipOn, !hasStock && styles.chipDisabled]}
                                    onPress={() => setSelectedSize(sObj.size)}
                                 >
                                    <Text style={[styles.chipText, isSelected && styles.chipOnText, !hasStock && styles.chipTextDisabled]}>
                                       {sObj.size} ({sObj.stock})
                                    </Text>
                                 </P>
                              );
                           })}
                        </ScrollView>

                        <P style={styles.addToCartBtn} onPress={handleAddToCart}>
                           <Plus size={18} color={T.onSolid} />
                           <Text style={styles.addToCartText}>Agregar al Carrito</Text>
                        </P>
                     </View>
                  )}
               </View>
            )}

            {showCart && (
               <View style={[styles.rightPanel, split && styles.rightSplit]}>
                  <View style={styles.cartHeaderSticky}>
                     <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                        <ShoppingBag size={20} color={T.ink} />
                        <Text style={styles.cartHeaderTitle} numberOfLines={1}>Carrito</Text>
                        {cartCount > 0 && (
                           <View style={styles.cartHeaderBadge}>
                              <Text style={styles.cartHeaderBadgeText}>{cartCount}</Text>
                           </View>
                        )}
                        {comboInfo.eligibleCount > 0 && (
                           <View style={styles.cartHeaderComboBadge}>
                              <Crown size={10} color="#7C3AED" />
                              <Text style={styles.cartHeaderComboText}>
                                 {comboInfo.eligibleCount} {comboInfo.eligibleCount === 1 ? 'combo' : 'combos'}
                              </Text>
                           </View>
                        )}
                        {discountActive && (
                           <View style={styles.cartHeaderDiscountBadge}>
                              <Tag size={10} color="#B45309" />
                              <Text style={styles.cartHeaderDiscountText}>
                                 {discountType === 'percent'
                                    ? `-${discountValue}%`
                                    : discountType === 'eur'
                                       ? `-€${discountValue}`
                                       : `-$${discountValue}`}
                              </Text>
                           </View>
                        )}
                     </View>
                     <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <P
                           style={[styles.headerActionBtn, cart.length === 0 && { opacity: 0.35 }]}
                           onPress={handleClearCart}
                           disabled={cart.length === 0}
                           accessibilityLabel="Vaciar carrito y borrador"
                        >
                           <Trash2 size={13} color={T.ink} />
                        </P>
                        <P style={styles.headerActionBtn} onPress={() => setShowComboApply(true)}>
                           <Crown size={13} color={T.ink} />
                        </P>
                        <P style={styles.headerActionBtn} onPress={() => setShowComboManager(true)}>
                           <Settings size={13} color={T.ink} />
                        </P>
                        <View style={{ alignItems: 'flex-end' }}>
                           {isFullBsPayment ? (
                              <>
                                 <Text style={styles.cartHeaderTotal}>
                                    {totalBSExpected.toFixed(2)} Bs
                                 </Text>
                                 {usdToBsRate > 0 && (
                                    <Text style={styles.cartHeaderTotalUsd}>
                                       ≈ ${totalBSExpectedUSDEquiv.toFixed(2)} USD
                                    </Text>
                                 )}
                              </>
                           ) : (
                              <>
                                 <Text style={styles.cartHeaderTotal}>${totalUSD.toFixed(2)}</Text>
                                 {totalBSRef > 0 && (
                                    <Text style={styles.cartHeaderTotalUsd}>
                                       €{totalBSRef.toFixed(2)} ref
                                    </Text>
                                 )}
                              </>
                           )}
                        </View>
                     </View>
                  </View>

                  <ScrollView
                     style={styles.cartScroll}
                     showsVerticalScrollIndicator={true}
                     contentContainerStyle={{ paddingBottom: 24, paddingRight: 4 }}
                     keyboardShouldPersistTaps="handled"
                  >
                     {cart.length === 0 ? (
                        <Text style={styles.emptyCartText}>
                           El carrito está vacío. Selecciona prendas del catálogo para iniciar la venta.
                        </Text>
                     ) : (
                        pricedCart.map((item, idx) => {
                           const itemKey = `${item.productId}_${item.color}_${item.size}`;
                           const consumed = consumedByCombos[itemKey] || 0;
                           const isFullyInCombo = consumed > 0 && consumed >= item.quantity;
                           const isPartiallyInCombo = consumed > 0 && consumed < item.quantity;
                           const remainingQty = Math.max(0, item.quantity - consumed);
                           const resolvedProduct = products.find((p) => (p.id || p.code) === item.productId);
                           const isConjunto = resolvedProduct?.category === 'Conjuntos';
                           const itemCode = item.productCode || resolvedProduct?.code || 'S/N';

                           return (
                              <View key={itemKey} style={styles.cartItemRow}>
                                 <Pressable onPress={() => item.productImage && setViewerImage(item.productImage)}>
                                    <Cover uri={item.productImage} name={item.name} bg={T.imgBg} fg={T.line} style={styles.cartItemImg} />
                                 </Pressable>
                                 <View style={{ flex: 1, minWidth: 120 }}>
                                    <Text style={styles.cartItemName} numberOfLines={2}>
                                       <Text style={styles.cartItemCode}>[{itemCode}] </Text>
                                       {item.name}
                                    </Text>
                                    <Text style={styles.cartItemDetail}>Color: {item.color} · Talla: {item.size}</Text>
                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                                       <Text style={styles.cartItemPrice}>${item.unitPrice.toFixed(2)} c/u</Text>
                                       {item.bsRefUnit > 0 && (
                                          <Text style={styles.cartItemPriceBS}>· €{item.bsRefUnit.toFixed(2)}</Text>
                                       )}
                                       {isConjunto && (
                                          <View style={styles.wholesaleItemBadge}>
                                             <Text style={styles.wholesaleItemBadgeText}>2 PZAS</Text>
                                          </View>
                                       )}
                                       {item.isWholesalePrice && (
                                          <View style={styles.wholesaleItemBadge}>
                                             <Text style={styles.wholesaleItemBadgeText}>MAYOR</Text>
                                          </View>
                                       )}
                                       {isFullyInCombo && (
                                          <View style={styles.comboItemBadge}>
                                             <Crown size={8} color="#7C3AED" />
                                             <Text style={styles.comboItemBadgeText}>COMBO</Text>
                                          </View>
                                       )}
                                       {isPartiallyInCombo && (
                                          <View style={styles.comboPartialBadge}>
                                             <Crown size={8} color="#7C3AED" />
                                             <Text style={styles.comboItemBadgeText}>
                                                COMBO ×{consumed}
                                             </Text>
                                          </View>
                                       )}
                                    </View>
                                 </View>

                                 <View style={styles.qtyControls}>
                                    <P style={styles.qtyBtn} onPress={() => updateCartQuantity(idx, -1)}>
                                       <Minus size={13} color={T.ink} />
                                    </P>
                                    <Text style={styles.qtyText}>{item.quantity}</Text>
                                    <P style={styles.qtyBtn} onPress={() => updateCartQuantity(idx, 1)}>
                                       <Plus size={13} color={T.ink} />
                                    </P>
                                 </View>

                                 <View style={{ alignItems: 'flex-end', minWidth: 76 }}>
                                    <Text style={styles.cartItemSubtotal}>${item.totalPrice.toFixed(2)}</Text>
                                    {item.bsRefTotal > 0 && (
                                       <Text style={styles.cartItemSubtotalBS}>
                                          {(item.bsRefTotal * eurToBsRate).toFixed(2)} Bs
                                       </Text>
                                    )}
                                    {consumed > 0 && (
                                       <Text style={styles.cartItemComboNote} numberOfLines={1}>
                                          {isFullyInCombo
                                             ? 'en combo'
                                             : `${remainingQty}/${item.quantity} libres`}
                                       </Text>
                                    )}
                                 </View>

                                 <P style={styles.cartDeleteBtn} onPress={() => removeFromCart(idx)}>
                                    <Trash2 size={13} color={T.inkMute} />
                                 </P>
                              </View>
                           );
                        })
                     )}

                     {/* 👈 CAMBIO 4: Mostramos el conteo de piezas equivalentes en el banner */}
                     {isWholesale && (
                        <View style={styles.wholesaleBanner}>
                           <Crown size={14} color="#047857" />
                           <View style={{ flex: 1 }}>
                              <Text style={styles.wholesaleBannerTitle}>Modo Mayor Activo</Text>
                              <Text style={styles.wholesaleBannerSub}>
                                 {wholesalePiecesCount} piezas (equiv.) · precios mayor aplicados
                              </Text>
                           </View>
                        </View>
                     )}

                     {checkout}
                  </ScrollView>

                  <View style={styles.cartFooterSticky}>
                     {!isFullBsPayment && totalBSRef > 0 && (
                        <View style={styles.cartFooterBSRow}>
                           <Text style={styles.cartFooterBSLabel}>Equiv. Bs:</Text>
                           <Text style={styles.cartFooterBSValue}>
                              {totalBSExpected.toFixed(2)} Bs{' '}
                              <Text style={styles.cartFooterBSRef}>
                                 (€{totalBSRef.toFixed(2)} @ {eurToBsRate})
                              </Text>
                           </Text>
                        </View>
                     )}

                     <P
                        style={[styles.completeSaleBtn, processing && { opacity: 0.7 }]}
                        onPress={handleCompleteSale}
                        disabled={processing}
                     >
                        {processing ? (
                           <ActivityIndicator color={T.onSolid} size="small" />
                        ) : (
                           <>
                              <CheckCircle2 size={20} color={T.onSolid} />
                              <Text style={styles.completeSaleText}>Completar y Generar Ticket</Text>
                           </>
                        )}
                     </P>
                  </View>
               </View>
            )}
         </View>

         <Modal visible={!!viewerImage} transparent animationType="fade">
            <View style={styles.viewerOverlay}>
               <Pressable style={styles.viewerClose} onPress={() => setViewerImage(null)}>
                  <X color={T.onBar} size={28} />
               </Pressable>
               {viewerImage && (
                  <Image source={{ uri: viewerImage }} style={{ width: '100%', height: '80%' }} contentFit="contain" />
               )}
            </View>
         </Modal>

         <Modal visible={showSplitModal} transparent animationType="fade">
            <View style={styles.modalOverlayCenter}>
               <View style={styles.sellerModalCard}>
                  <View style={styles.sellerModalHeader}>
                     <Text style={styles.sellerModalTitle}>Agregar Pago</Text>
                     <P onPress={closeSplitModal}>
                        <X size={20} color={T.onBar} />
                     </P>
                  </View>
                  <ScrollView style={{ padding: 20 }}>
                     <Text style={styles.subLabel}>Método:</Text>
                     <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                        {PAYMENT_OPTIONS.map((m) => {
                           const IconComp = m.icon;
                           const active = newSplitMethod === m.id;
                           const isBS = m.id === 'pago_movil';
                           return (
                              <P
                                 key={m.id}
                                 style={[
                                    styles.chip,
                                    active && styles.chipOn,
                                    { flexDirection: 'row', gap: 4, flexGrow: 1, flexBasis: '46%', justifyContent: 'center' },
                                 ]}
                                 onPress={() => setNewSplitMethod(m.id as PaymentMethod)}
                              >
                                 <IconComp size={14} color={active ? T.onSolid : T.inkMute} />
                                 <Text style={[styles.chipText, active && styles.chipOnText]}>
                                    {m.label} {isBS ? '· Bs' : '· USD'}
                                 </Text>
                              </P>
                           );
                        })}
                     </View>

                     {newSplitMethod === 'pago_movil' && (
                        <View style={styles.splitHint}>
                           <Coins size={14} color="#6366F1" />
                           <Text style={styles.splitHintText}>
                              El monto en Bs se convierte a USD usando la tasa del día (1 USD = {usdToBsRate} Bs).
                           </Text>
                        </View>
                     )}

                     <Text style={styles.subLabel}>
                        Monto ({newSplitMethod === 'pago_movil' ? 'Bs' : 'USD $'}):
                     </Text>
                     <TextInput
                        style={styles.sellerInput}
                        value={newSplitAmount}
                        onChangeText={setNewSplitAmount}
                        keyboardType="numeric"
                        placeholder="0.00"
                        placeholderTextColor={T.inkMute}
                        autoFocus
                     />

                     {newSplitMethod === 'pago_movil' && parseFloat(newSplitAmount) > 0 && (
                        <View style={styles.splitConvertPreview}>
                           <Text style={styles.splitConvertText}>
                              ≈ ${(parseFloat(newSplitAmount) / usdToBsRate).toFixed(2)} USD equivalentes
                           </Text>
                        </View>
                     )}

                     <Text style={[styles.subLabel, { marginTop: 12 }]}>Referencia (opcional):</Text>
                     <TextInput
                        style={styles.sellerInput}
                        value={newSplitRef}
                        onChangeText={setNewSplitRef}
                        placeholder="Nº de referencia, últimos dígitos..."
                        placeholderTextColor={T.inkMute}
                     />

                     <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                        <P style={styles.sellerCancelBtn} onPress={closeSplitModal}>
                           <Text style={styles.sellerCancelText}>Cancelar</Text>
                        </P>
                        <P style={styles.sellerSaveBtn} onPress={handleAddSplit}>
                           <Text style={styles.sellerSaveText}>Agregar</Text>
                        </P>
                     </View>
                  </ScrollView>
               </View>
            </View>
         </Modal>

         <Modal visible={showDiscountModal} transparent animationType="fade">
            <View style={styles.modalOverlayCenter}>
               <View style={styles.sellerModalCard}>
                  <View style={styles.sellerModalHeader}>
                     <Text style={styles.sellerModalTitle}>Aplicar Descuento</Text>
                     <P onPress={() => setShowDiscountModal(false)}>
                        <X size={20} color={T.onBar} />
                     </P>
                  </View>
                  <ScrollView style={{ padding: 20 }} keyboardShouldPersistTaps="handled">
                     <Text style={styles.subLabel}>Tipo:</Text>
                     <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                        <P
                           style={[styles.chip, discountType === 'percent' && styles.chipOn, { flexGrow: 1, flexBasis: '30%', justifyContent: 'center' }]}
                           onPress={() => { setDiscountType('percent'); setDiscountValue(''); }}
                        >
                           <Percent size={14} color={discountType === 'percent' ? T.onSolid : T.inkMute} />
                           <Text style={[styles.chipText, discountType === 'percent' && styles.chipOnText]}>
                              Porcentaje
                           </Text>
                        </P>
                        <P
                           style={[styles.chip, discountType === 'fixed' && styles.chipOn, { flexGrow: 1, flexBasis: '30%', justifyContent: 'center' }]}
                           onPress={() => { setDiscountType('fixed'); setDiscountValue(''); }}
                        >
                           <DollarSign size={14} color={discountType === 'fixed' ? T.onSolid : T.inkMute} />
                           <Text style={[styles.chipText, discountType === 'fixed' && styles.chipOnText]}>
                              Monto USD
                           </Text>
                        </P>
                        <P
                           style={[styles.chip, discountType === 'eur' && styles.chipOn, { flexGrow: 1, flexBasis: '30%', justifyContent: 'center' }]}
                           onPress={() => { setDiscountType('eur'); setDiscountValue(''); }}
                        >
                           <Euro size={14} color={discountType === 'eur' ? T.onSolid : T.inkMute} />
                           <Text style={[styles.chipText, discountType === 'eur' && styles.chipOnText]}>
                              Monto €
                           </Text>
                        </P>
                     </View>

                     {discountType === 'percent' && (
                        <>
                           <Text style={styles.subLabel}>Presets:</Text>
                           <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                              {[5, 10, 15, 20, 25, 30].map((p) => (
                                 <P
                                    key={p}
                                    style={[styles.chip, discountValue === String(p) && styles.chipOn]}
                                    onPress={() => setDiscountValue(String(p))}
                                 >
                                    <Text style={[styles.chipText, discountValue === String(p) && styles.chipOnText]}>
                                       {p}%
                                    </Text>
                                 </P>
                              ))}
                           </View>
                        </>
                     )}

                     {discountType === 'fixed' && (
                        <>
                           <Text style={styles.subLabel}>Presets (USD):</Text>
                           <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                              {[1, 2, 5, 10, 20, 50].map((d) => (
                                 <P
                                    key={d}
                                    style={[styles.chip, discountValue === String(d) && styles.chipOn]}
                                    onPress={() => setDiscountValue(String(d))}
                                 >
                                    <Text style={[styles.chipText, discountValue === String(d) && styles.chipOnText]}>
                                       ${d}
                                    </Text>
                                 </P>
                              ))}
                           </View>
                        </>
                     )}

                     {discountType === 'eur' && (
                        <>
                           <Text style={styles.subLabel}>Presets (€ ref. Euro/Bs):</Text>
                           <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                              {[1, 2, 5, 10, 20, 50].map((d) => (
                                 <P
                                    key={d}
                                    style={[styles.chip, discountValue === String(d) && styles.chipOn]}
                                    onPress={() => setDiscountValue(String(d))}
                                 >
                                    <Text style={[styles.chipText, discountValue === String(d) && styles.chipOnText]}>
                                       €{d}
                                    </Text>
                                 </P>
                              ))}
                           </View>
                        </>
                     )}

                     <Text style={styles.subLabel}>
                        {discountType === 'percent'
                           ? 'Porcentaje (0-100):'
                           : discountType === 'eur'
                              ? 'Monto exacto en € (ref. Euro/Bs):'
                              : 'Monto en USD:'}
                     </Text>
                     <TextInput
                        style={styles.sellerInput}
                        value={discountValue}
                        onChangeText={(v) => setDiscountValue(v.replace(/[^0-9.]/g, ''))}
                        keyboardType="numeric"
                        placeholder={discountType === 'percent' ? '10' : discountType === 'eur' ? '5.00' : '5.00'}
                        placeholderTextColor={T.inkMute}
                        autoFocus
                     />

                     {(explicitDiscountUSD > 0 || explicitDiscountBS > 0) && (
                        <View style={[styles.splitConvertPreview, { marginTop: 12 }]}>
                           <Text style={[styles.splitConvertText, { fontWeight: '800', color: '#B45309' }]}>
                              Descuento: -${explicitDiscountUSD.toFixed(2)} USD
                           </Text>
                           {explicitDiscountBS > 0 && (
                              <Text style={[styles.splitConvertText, { color: '#7C3AED', marginTop: 4 }]}>
                                 ≈ -{explicitDiscountBS.toFixed(2)} Bs
                              </Text>
                           )}
                           {discountType === 'eur' && (
                              <Text style={[styles.splitConvertText, { color: '#4338CA', marginTop: 4 }]}>
                                 -€{discountValue} ref. Euro/Bs
                              </Text>
                           )}
                        </View>
                     )}

                     <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                        <P style={styles.sellerCancelBtn} onPress={() => setShowDiscountModal(false)}>
                           <Text style={styles.sellerCancelText}>Cancelar</Text>
                        </P>
                        <P
                           style={[
                              styles.sellerSaveBtn,
                              (!Number.isFinite(parseFloat(discountValue)) || parseFloat(discountValue) <= 0) && { opacity: 0.5 },
                           ]}
                           onPress={applyDiscount}
                           disabled={!Number.isFinite(parseFloat(discountValue)) || parseFloat(discountValue) <= 0}
                        >
                           <Text style={styles.sellerSaveText}>Aplicar</Text>
                        </P>
                     </View>
                  </ScrollView>
               </View>
            </View>
         </Modal>

         <Modal visible={sellerModalOpen} transparent animationType="fade">
            <View style={styles.modalOverlayCenter}>
               <View style={styles.sellerModalCard}>
                  <View style={styles.sellerModalHeader}>
                     <Text style={styles.sellerModalTitle}>
                        {sellerModalMode === 'edit' ? 'Editar Vendedor' : 'Nuevo Vendedor'}
                     </Text>
                     <P onPress={closeSellerModal}>
                        <X size={20} color={T.onBar} />
                     </P>
                  </View>
                  <View style={{ padding: 20 }}>
                     <Text style={styles.subLabel}>Nombre completo:</Text>
                     <TextInput
                        style={styles.sellerInput}
                        value={sellerNameInput}
                        onChangeText={setSellerNameInput}
                        placeholder="Ej. María Pérez"
                        placeholderTextColor={T.inkMute}
                        autoFocus
                        editable={!savingSeller}
                     />
                     <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                        <P style={styles.sellerCancelBtn} onPress={closeSellerModal} disabled={savingSeller}>
                           <Text style={styles.sellerCancelText}>Cancelar</Text>
                        </P>
                        <P style={[styles.sellerSaveBtn, savingSeller && { opacity: 0.6 }]} onPress={handleSaveSeller} disabled={savingSeller}>
                           {savingSeller ? (
                              <ActivityIndicator size="small" color={T.onSolid} />
                           ) : (
                              <Text style={styles.sellerSaveText}>
                                 {sellerModalMode === 'edit' ? 'Guardar Cambios' : 'Crear'}
                              </Text>
                           )}
                        </P>
                     </View>
                  </View>
               </View>
            </View>
         </Modal>

         <Modal visible={showRatesModal} transparent animationType="fade">
            <View style={styles.modalOverlayCenter}>
               <View style={styles.sellerModalCard}>
                  <View style={styles.sellerModalHeader}>
                     <Text style={styles.sellerModalTitle}>Tasas del Día</Text>
                     <P onPress={closeRatesModal}>
                        <X size={20} color={T.onBar} />
                     </P>
                  </View>
                  <ScrollView style={{ padding: 20 }} keyboardShouldPersistTaps="handled">
                     <View style={styles.rateCentralBanner}>
                        <Clock3 size={14} color="#4338CA" />
                        <Text style={styles.rateCentralText}>
                           Tasa central compartida. Al guardar, todos los vendedores conectados la recibirán en tiempo real.
                        </Text>
                     </View>

                     <Text style={styles.subLabel}>1 EUR =</Text>
                     <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                        <TextInput
                           style={[styles.sellerInput, { flex: 1 }]}
                           value={eurRateInput}
                           onChangeText={handleEurRateChange}
                           keyboardType="decimal-pad"
                           placeholder="50"
                           placeholderTextColor={T.inkMute}
                           selectTextOnFocus
                           editable={!savingRates}
                        />
                        <Text style={{ fontSize: 15, fontWeight: '800', color: T.inkSoft }}>Bs</Text>
                     </View>
                     <Text style={styles.rateRowHint}>
                        Referencia para precios en Bs/€ del catálogo
                     </Text>

                     <Text style={[styles.subLabel, { marginTop: 14 }]}>1 USD =</Text>
                     <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                        <TextInput
                           style={[styles.sellerInput, { flex: 1 }]}
                           value={usdRateInput}
                           onChangeText={handleUsdRateChange}
                           keyboardType="decimal-pad"
                           placeholder="40"
                           placeholderTextColor={T.inkMute}
                           selectTextOnFocus
                           editable={!savingRates}
                        />
                        <Text style={{ fontSize: 15, fontWeight: '800', color: T.inkSoft }}>Bs</Text>
                     </View>
                     <Text style={styles.rateRowHint}>
                        Conversión de pagos en Bs → USD equivalentes
                     </Text>

                     <P
                        style={[styles.autoRateBtn, fetchingRates && { opacity: 0.7 }]}
                        onPress={handleFetchRemoteRates}
                        disabled={fetchingRates || savingRates}
                     >
                        {fetchingRates ? (
                           <ActivityIndicator size="small" color="#4338CA" />
                        ) : (
                           <RefreshCw size={14} color="#4338CA" />
                        )}
                        <Text style={styles.autoRateBtnText}>
                           {fetchingRates ? 'Consultando API…' : 'Consultar tasas automáticamente'}
                        </Text>
                     </P>

                     {ratesFeedback ? (
                        <View style={styles.rateFeedbackBox}>
                           <Check size={13} color="#047857" />
                           <Text style={styles.rateFeedbackText}>{ratesFeedback}</Text>
                        </View>
                     ) : null}

                     {ratesMeta.updatedAt > 0 ? (
                        <Text style={styles.rateUpdatedText}>
                           Última publicación: {new Date(ratesMeta.updatedAt).toLocaleString('es-VE')}
                           {ratesMeta.updatedBy ? ` · ${ratesMeta.updatedBy}` : ''}
                        </Text>
                     ) : null}

                     <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
                        <P style={styles.sellerCancelBtn} onPress={closeRatesModal} disabled={savingRates}>
                           <Text style={styles.sellerCancelText}>Cancelar</Text>
                        </P>
                        <P
                           style={[styles.sellerSaveBtn, (savingRates || fetchingRates) && { opacity: 0.7 }]}
                           onPress={handleSaveRates}
                           disabled={savingRates || fetchingRates}
                        >
                           {savingRates ? (
                              <ActivityIndicator size="small" color={T.onSolid} />
                           ) : (
                              <Text style={styles.sellerSaveText}>Guardar tasas</Text>
                           )}
                        </P>
                     </View>
                  </ScrollView>
               </View>
            </View>
         </Modal>

         <ComboManagerModal
            visible={showComboManager}
            onClose={() => setShowComboManager(false)}
            combos={combos}
            availableCategories={availableCategories}
         />

         <ComboApplyModal
            visible={showComboApply}
            onClose={() => setShowComboApply(false)}
            combos={combos.filter((c) => c.isActive)}
            cart={cart}
            products={products}
            appliedCombos={appliedCombos}
            onChange={setAppliedCombos}
         />

         <SaleReceiptModal
            sale={lastCompletedSale}
            visible={!!lastCompletedSale}
            onClose={() => setLastCompletedSale(null)}
         />
      </View>
   );
};

const btn = {
   flexDirection: 'row' as const,
   alignItems: 'center' as const,
   justifyContent: 'center' as const,
   borderRadius: 10,
};
const chipBase = { borderWidth: 1, borderColor: T.line, borderRadius: 8 };

const styles = StyleSheet.create({
   container: { flex: 1, backgroundColor: T.bg },
   pressed: { transform: [{ scale: 0.97 }], opacity: 0.85 },
   body: {
      flex: 1,
      width: '100%',
      maxWidth: 1280,
      alignSelf: 'center',
   },
   bodySplit: { flexDirection: 'row' },
   head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
   panelTitle: { ...display, fontSize: 30, lineHeight: 30, fontWeight: '800', color: T.ink, textTransform: 'uppercase', flexShrink: 1 },
   subLabel: { fontSize: 12, fontWeight: '700', color: T.inkSoft, marginBottom: 6 },
   chipOn: { backgroundColor: T.solid, borderColor: T.solid },
   chipOnText: { color: T.onSolid, fontWeight: '800' },

   tabs: { flexDirection: 'row', gap: 4, padding: 4, margin: 12, marginBottom: 0, borderRadius: 12, backgroundColor: T.surface },
   tab: { ...btn, flex: 1, height: 44, gap: 8, borderRadius: 9 },
   tabOn: { backgroundColor: T.solid },
   tabText: { fontSize: 14, fontWeight: '700', color: T.inkSoft },
   tabTextOn: { color: T.onSolid },
   tabBadge: { minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, backgroundColor: T.solid, alignItems: 'center', justifyContent: 'center' },
   tabBadgeText: { fontSize: 11, fontWeight: '800', color: T.onSolid },

   leftPanel: { flex: 1, padding: 16, height: '100%', overflow: 'hidden' },
   leftSplit: { flex: 1.25, padding: 22, paddingRight: 18, height: '100%', overflow: 'hidden' },
   rightPanel: { flex: 1, padding: 16 },
   rightSplit: {
      maxWidth: 470,
      padding: 22,
      backgroundColor: T.surface,
      borderLeftWidth: 1,
      borderLeftColor: T.line,
   },

   catalogListWrapper: { flex: 1, minHeight: 0 },
   productsScroll: { flex: 1 },
   productCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 12, marginBottom: 8, backgroundColor: T.surface, borderWidth: 2, borderColor: 'transparent' },
   productCardSelected: { borderColor: T.ink, backgroundColor: T.bg },
   productImg: { width: 52, height: 66, borderRadius: 8 },
   productBrand: { fontSize: 12, fontWeight: '700', color: T.inkMute },
   productName: { fontSize: 14, fontWeight: '700', color: T.ink },
   productCode: { fontSize: 11, color: T.inkMute },

   priceColumn: { alignItems: 'flex-end', gap: 3, flexShrink: 0 },
   productPrice: { ...display, fontSize: 20, lineHeight: 20, fontWeight: '800', color: T.ink, textAlign: 'right' },
   wholesalePriceRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
   wholesalePriceText: { ...display, fontSize: 13, lineHeight: 13, fontWeight: '700', color: '#059669' },
   wholesaleTag: { fontSize: 9, fontWeight: '800', color: '#059669', backgroundColor: '#ECFDF5', paddingHorizontal: 4, paddingVertical: 1, borderRadius: 3, overflow: 'hidden' },
   bsRefSmall: { fontSize: 10, color: '#7C3AED', fontWeight: '700' },

   paginationBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: T.line, paddingVertical: 10, marginTop: 4, flexShrink: 0 },
   pageNavBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6, paddingHorizontal: 8 },
   pageNavDisabled: { opacity: 0.3 },
   pageNavText: { fontSize: 13, fontWeight: '700', color: T.ink },
   pageIndicator: { ...display, fontSize: 22, fontWeight: '700', color: T.inkMute },

   selectionModal: { backgroundColor: T.bg, borderRadius: 14, borderWidth: 2, borderColor: T.ink, padding: 14, marginTop: 12 },
   selectionTitle: { fontSize: 14, fontWeight: '800', color: T.ink, flex: 1, marginRight: 8 },
   chip: { ...chipBase, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7 },
   chipAdd: { backgroundColor: T.surface },
   chipText: { fontSize: 12, fontWeight: '600', color: T.inkSoft },
   chipDisabled: { opacity: 0.4 },
   chipTextDisabled: { textDecorationLine: 'line-through' },
   swatch: { width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(0,0,0,0.2)' },
   addToCartBtn: { ...btn, height: 48, gap: 8, backgroundColor: T.solid, marginTop: 4 },
   addToCartText: { fontSize: 14, fontWeight: '800', color: T.onSolid },

   cartScroll: { flex: 1 },
   emptyCartText: { fontSize: 14, color: T.inkMute, textAlign: 'center', marginTop: 40, lineHeight: 21 },
   cartItemRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: T.line },
   cartItemImg: { width: 44, height: 56, borderRadius: 6 },
   cartItemName: { fontSize: 14, fontWeight: '700', color: T.ink },
   cartItemCode: { fontSize: 12, fontWeight: '800', color: '#7C3AED' },
   cartItemDetail: { fontSize: 12, color: T.inkMute },
   cartItemPrice: { fontSize: 12, color: T.inkSoft, fontWeight: '700' },
   cartItemPriceBS: { fontSize: 12, color: '#7C3AED', fontWeight: '700' },
   cartItemComboNote: { fontSize: 9, color: '#7C3AED', fontWeight: '700', marginTop: 2 },
   wholesaleItemBadge: { backgroundColor: '#ECFDF5', paddingHorizontal: 4, paddingVertical: 1, borderRadius: 3, borderWidth: 1, borderColor: '#A7F3D0' },
   wholesaleItemBadgeText: { fontSize: 8, fontWeight: '800', color: '#047857' },
   qtyControls: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: T.line, borderRadius: 10, backgroundColor: T.bg },
   qtyBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
   qtyText: { ...display, fontSize: 22, fontWeight: '700', color: T.ink, minWidth: 26, textAlign: 'center' },
   cartItemSubtotal: { ...display, fontSize: 20, lineHeight: 20, fontWeight: '800', color: T.ink, textAlign: 'right' },
   cartItemSubtotalBS: { fontSize: 11, color: '#7C3AED', fontWeight: '700', textAlign: 'right', marginTop: 2 },
   cartDeleteBtn: { width: 30, height: 30, borderRadius: 6, borderWidth: 1, borderColor: T.line, backgroundColor: T.bg, alignItems: 'center', justifyContent: 'center' },

   rateRowHint: {
      fontSize: 10,
      color: '#6366F1',
      fontStyle: 'italic',
      marginTop: 4,
      marginBottom: 2,
      marginLeft: 68,
   },

   addSplitBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: T.line, backgroundColor: T.bg },
   addSplitText: { fontSize: 11, fontWeight: '800', color: T.ink },
   emptySplitsText: { fontSize: 12, color: T.inkMute, fontStyle: 'italic', marginBottom: 10, textAlign: 'center' },
   splitsList: { gap: 6, marginBottom: 10 },
   splitRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 6, backgroundColor: T.bg, borderWidth: 1, borderColor: T.line, borderRadius: 8 },
   splitIconBox: { width: 26, height: 26, borderRadius: 6, backgroundColor: T.surface, borderWidth: 1, borderColor: T.line, alignItems: 'center', justifyContent: 'center' },
   splitMethod: { fontSize: 12, fontWeight: '800', color: T.ink },
   splitRef: { fontSize: 10, color: T.inkMute, marginTop: 1 },
   splitAmount: { ...display, fontSize: 14, fontWeight: '800', color: T.ink, minWidth: 80, textAlign: 'right' },
   splitDeleteBtn: { width: 24, height: 24, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },

   customerInputsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
   inputWithIcon: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: T.line, backgroundColor: T.bg },
   smallInput: { flex: 1, fontSize: 14, color: T.ink, paddingVertical: 0, paddingHorizontal: 0, margin: 0, textAlignVertical: 'center', height: '100%', ...(Platform.OS === 'web' ? { outlineStyle: 'none' as any } : {}) },

   completeSaleBtn: { ...btn, height: 52, gap: 10, backgroundColor: '#2BC526' },
   completeSaleText: { fontSize: 16, fontWeight: '800', color: T.onSolid },

   checkoutSection: {
      paddingTop: 12,
      marginTop: 4,
      borderTopWidth: 1,
      borderTopColor: T.line,
   },

   viewerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center' },
   viewerClose: { position: 'absolute', top: 40, right: 20, zIndex: 10, padding: 8, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 20 },

   modalOverlayCenter: { flex: 1, backgroundColor: T.overlay, justifyContent: 'center', alignItems: 'center', padding: 20 },
   sellerModalCard: { width: '100%', maxWidth: 400, backgroundColor: T.bg, borderRadius: 16, overflow: 'hidden', maxHeight: '90%' },
   sellerModalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, backgroundColor: T.bar },
   sellerModalTitle: { ...display, fontSize: 22, fontWeight: '800', color: T.onBar, textTransform: 'uppercase' },
   sellerInput: { borderWidth: 1, borderColor: T.line, borderRadius: 10, backgroundColor: T.bg, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: T.ink },
   sellerCancelBtn: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 8, borderWidth: 1, borderColor: T.line },
   sellerCancelText: { fontSize: 13, fontWeight: '700', color: T.inkSoft },
   sellerSaveBtn: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 8, backgroundColor: T.solid },
   sellerSaveText: { fontSize: 13, fontWeight: '800', color: T.onSolid },

   sellerMiniBtn: { width: 28, height: 28, borderRadius: 6, borderWidth: 1, borderColor: T.line, backgroundColor: T.bg, alignItems: 'center', justifyContent: 'center' },
   sellerMiniBtnDanger: { width: 28, height: 28, borderRadius: 6, borderWidth: 1, borderColor: '#FCA5A5', backgroundColor: '#FEF2F2', alignItems: 'center', justifyContent: 'center' },

   wholesaleBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#10B981', borderRadius: 10, marginBottom: 12, marginTop: 10 },
   wholesaleBannerTitle: { fontSize: 12, fontWeight: '800', color: '#047857', textTransform: 'uppercase', letterSpacing: 0.5 },
   wholesaleBannerSub: { fontSize: 11, color: '#059669', marginTop: 1 },

   splitHint: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: '#EEF2FF',
      borderWidth: 1,
      borderColor: '#C7D2FE',
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      marginBottom: 12,
   },
   splitHintText: {
      flex: 1,
      fontSize: 11,
      color: '#4338CA',
      fontWeight: '600',
      lineHeight: 14,
   },
   splitConvertPreview: {
      marginTop: -4,
      marginBottom: 12,
      paddingHorizontal: 10,
      paddingVertical: 6,
      backgroundColor: T.surface,
      borderWidth: 1,
      borderColor: T.line,
      borderRadius: 6,
   },
   splitConvertText: {
      fontSize: 12,
      fontWeight: '700',
      color: T.inkSoft,
      textAlign: 'center',
   },

   cartHeaderSticky: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: T.line,
      backgroundColor: T.surface,
      gap: 10,
   },
   cartHeaderTitle: {
      ...display,
      fontSize: 18,
      fontWeight: '800',
      color: T.ink,
      textTransform: 'uppercase',
   },
   cartHeaderBadge: {
      minWidth: 20,
      height: 20,
      paddingHorizontal: 5,
      borderRadius: 10,
      backgroundColor: T.solid,
      alignItems: 'center',
      justifyContent: 'center',
   },
   cartHeaderBadgeText: {
      fontSize: 11,
      fontWeight: '800',
      color: T.onSolid,
   },
   cartHeaderTotal: {
      ...display,
      fontSize: 22,
      fontWeight: '800',
      color: T.ink,
   },
   cartHeaderTotalUsd: {
      fontSize: 10,
      fontWeight: '700',
      color: T.inkMute,
      marginTop: 2,
   },

   cartFooterSticky: {
      borderTopWidth: 1,
      borderTopColor: T.line,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 14,
      backgroundColor: T.surface,
   },
   cartFooterBSRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      marginBottom: 8,
   },
   cartFooterBSLabel: {
      fontSize: 11,
      fontWeight: '700',
      color: T.inkMute,
      textTransform: 'uppercase',
   },
   cartFooterBSValue: {
      ...display,
      fontSize: 16,
      fontWeight: '800',
      color: '#7C3AED',
   },
   cartFooterBSRef: {
      fontSize: 11,
      fontWeight: '600',
      color: '#A78BFA',
   },

   sectionRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 6,
   },
   sectionMiniLabel: {
      fontSize: 10,
      fontWeight: '800',
      color: T.inkMute,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
   },
   chipSmall: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: T.line,
      backgroundColor: T.bg,
   },
   chipSmallText: {
      fontSize: 11,
      fontWeight: '700',
      color: T.inkSoft,
   },

   ratesChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: '#EEF2FF',
      borderWidth: 1,
      borderColor: '#C7D2FE',
      borderRadius: 8,
      marginTop: 6,
      marginBottom: 4,
   },
   ratesChipText: {
      flexShrink: 1,
      fontSize: 11,
      fontWeight: '700',
      color: '#4338CA',
   },
   ratesMetaText: {
      fontSize: 9,
      fontWeight: '600',
      color: '#6366F1',
      marginTop: 2,
   },
   rateCentralBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      padding: 10,
      backgroundColor: '#EEF2FF',
      borderWidth: 1,
      borderColor: '#C7D2FE',
      borderRadius: 8,
      marginBottom: 14,
   },
   rateCentralText: {
      flex: 1,
      fontSize: 11,
      fontWeight: '600',
      color: '#4338CA',
      lineHeight: 15,
   },
   autoRateBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 14,
      paddingVertical: 11,
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: '#C7D2FE',
      backgroundColor: '#EEF2FF',
   },
   autoRateBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: '#4338CA',
   },
   rateFeedbackBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      marginTop: 12,
      padding: 10,
      backgroundColor: '#F0FDF4',
      borderWidth: 1,
      borderColor: '#A7F3D0',
      borderRadius: 8,
   },
   rateFeedbackText: {
      flex: 1,
      fontSize: 11,
      fontWeight: '600',
      color: '#047857',
      lineHeight: 15,
   },
   rateUpdatedText: {
      fontSize: 10,
      fontWeight: '600',
      color: T.inkMute,
      marginTop: 10,
      fontStyle: 'italic',
   },

   fullBsToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: '#EEF2FF',
      borderWidth: 1,
      borderColor: '#C7D2FE',
      borderRadius: 10,
      marginTop: 8,
      marginBottom: 10,
   },
   fullBsToggleActive: {
      backgroundColor: '#4338CA',
      borderColor: '#4338CA',
   },
   fullBsToggleTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: '#4338CA',
   },
   fullBsToggleSub: {
      fontSize: 11,
      color: '#6366F1',
      marginTop: 2,
   },

   coverageBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 6,
      borderWidth: 1,
      marginTop: 6,
      marginBottom: 6,
   },
   coverageBarOk: {
      backgroundColor: '#F0FDF4',
      borderColor: '#A7F3D0',
   },
   coverageBarWarn: {
      backgroundColor: '#FFFBEB',
      borderColor: '#FDE68A',
   },
   coverageBarOver: {
      backgroundColor: '#FEF2F2',
      borderColor: '#FCA5A5',
   },
   coverageText: {
      fontSize: 11,
      fontWeight: '800',
      flex: 1,
   },

   accordionHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 10,
      marginTop: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: T.line,
      backgroundColor: T.bg,
   },
   accordionLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: T.inkSoft,
   },
   accordionDot: {
      color: '#10B981',
      fontWeight: '800',
   },

   cartHeaderComboBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: '#F5F3FF', borderWidth: 1, borderColor: '#DDD6FE' },
   cartHeaderComboText: { fontSize: 9, fontWeight: '800', color: '#7C3AED', textTransform: 'uppercase' },
   headerActionBtn: { width: 30, height: 30, borderRadius: 8, borderWidth: 1, borderColor: T.line, backgroundColor: T.surface, alignItems: 'center', justifyContent: 'center' },

   comboSection: {
      backgroundColor: '#F5F3FF',
      borderWidth: 1,
      borderColor: '#DDD6FE',
      borderRadius: 8,
      padding: 10,
      marginTop: 8,
      marginBottom: 8,
      gap: 6,
   },
   comboSectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingBottom: 6,
      borderBottomWidth: 1,
      borderBottomColor: 'rgba(124,58,237,0.2)',
   },
   comboSectionTitle: {
      fontSize: 11,
      fontWeight: '800',
      color: '#7C3AED',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      flex: 1,
   },
   comboSectionTotal: {
      ...display,
      fontSize: 14,
      fontWeight: '800',
      color: '#7C3AED',
   },
   comboItemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
   },
   comboDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: '#7C3AED',
   },
   comboItemName: {
      fontSize: 12,
      fontWeight: '700',
      color: T.ink,
      flex: 1,
   },
   comboItemAmount: {
      fontSize: 12,
      fontWeight: '800',
      color: '#7C3AED',
   },
   comboItemBadge: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 4, paddingVertical: 1, borderRadius: 3, backgroundColor: '#F5F3FF', borderWidth: 1, borderColor: '#DDD6FE' },
   comboPartialBadge: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 4, paddingVertical: 1, borderRadius: 3, backgroundColor: '#FFF7ED', borderWidth: 1, borderColor: '#FED7AA' },
   comboItemBadgeText: { fontSize: 8, fontWeight: '800', color: '#7C3AED' },

   cartHeaderDiscountBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      backgroundColor: '#FFFBEB',
      borderWidth: 1,
      borderColor: '#FDE68A',
   },
   cartHeaderDiscountText: {
      fontSize: 9,
      fontWeight: '800',
      color: '#B45309',
      textTransform: 'uppercase',
   },
   discountActiveBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      backgroundColor: '#FFFBEB',
      borderWidth: 1,
      borderColor: '#FDE68A',
      borderRadius: 8,
      marginBottom: 8,
   },
   discountActiveIconBox: {
      width: 28,
      height: 28,
      borderRadius: 6,
      backgroundColor: '#FEF3C7',
      borderWidth: 1,
      borderColor: '#FDE68A',
      alignItems: 'center',
      justifyContent: 'center',
   },
   discountActiveTitle: {
      fontSize: 12,
      fontWeight: '800',
      color: '#78350F',
   },
   discountActiveAmount: {
      fontSize: 11,
      fontWeight: '700',
      color: '#B45309',
      marginTop: 1,
   },
});
