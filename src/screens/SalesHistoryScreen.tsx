import React, { useState, useEffect, useMemo } from 'react';
import {
   View,
   Text,
   ScrollView,
   Pressable,
   StyleSheet,
   TextInput,
   Modal,
   FlatList,
   useWindowDimensions,
   Platform,
} from 'react-native';
import {
   Search,
   Receipt,
   Printer,
   MessageCircle,
   X,
   User,
   XCircle,
   AlertTriangle,
   FileText,
   CalendarDays,
   Filter,
   DollarSign,
   Banknote,
   Pencil,
   TrendingUp,
   RefreshCw,
} from 'lucide-react-native';
import {
   Sale,
   subscribeToSales,
   voidSale,
   formatDateTime,
   resyncSingleSaleProfit,
   getEffectiveItemPriceUSD,
} from '../services/salesHistoryService';
import { DateRangePickerModal } from '../components/DateRangePickerModal';
import { showAlert, showConfirm } from '../utils/alert';
import { EditSaleModal } from '../components/EditSaleModal';
import { calculateSaleProfit } from '../services/salesHistoryService';
import { auth } from '../services/firebase';
import { escapeHtml, openExternalLink, openPrintWindow } from '../utils/htmlUtils';
import { MONO as T, display } from '../design';

const STORE_NAME = 'JD Store';
const MAX = 1180;

const safeFixed = (val: any, decimals: number = 2): string => {
   const num = Number(val);
   return isNaN(num) ? (0).toFixed(decimals) : num.toFixed(decimals);
};

const getSaleBsAmounts = (sale: Sale): { totalBS: number; totalBSRef: number } => {
   const eurRate = Number(sale.eurToBsRate) || 0;
   const totalBS =
      Number(sale.totalBS) ||
      (sale.totalBSRef && eurRate > 0 ? Number(sale.totalBSRef) * eurRate : 0);
   const totalBSRef =
      Number(sale.totalBSRef) ||
      (totalBS > 0 && eurRate > 0 ? totalBS / eurRate : 0);
   return { totalBS, totalBSRef };
};

const getSaleDate = (createdAt: any): Date => {
   if (!createdAt) return new Date(0);
   if (typeof createdAt.toDate === 'function') return createdAt.toDate();
   if (createdAt.seconds) return new Date(createdAt.seconds * 1000);
   return new Date(createdAt);
};

const getStartOfDay = (date = new Date()) =>
   new Date(date.getFullYear(), date.getMonth(), date.getDate());

const getStartOfWeek = (date = new Date()): Date => {
   const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
   const day = d.getDay(); // 0=Dom, 1=Lun, ..., 6=Sáb
   const diff = day === 0 ? -6 : 1 - day; // si es domingo, retroceder 6 días
   d.setDate(d.getDate() + diff);
   return d;
};

const formatDateShort = (date: Date | null) => {
   if (!date) return '--/--/----';
   return `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1)
      .toString()
      .padStart(2, '0')}/${date.getFullYear()}`;
};

const P = ({ style, ...rest }: any) => (
   <Pressable {...rest} style={({ pressed }: any) => [style, pressed && styles.pressed]} />
);

const FilterChip = ({
   label,
   isActive,
   onPress,
}: {
   label: string;
   isActive: boolean;
   onPress: () => void;
}) => (
   <P style={[styles.chip, isActive && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, isActive && styles.chipTextActive]} numberOfLines={1}>{label}</Text>
   </P>
);

interface SalesHistoryScreenProps {
   isOwner?: boolean;
}

export const SalesHistoryScreen: React.FC<SalesHistoryScreenProps> = ({ isOwner = false }) => {
   const { width } = useWindowDimensions();
   const mobile = width < 600;
   const isTabletOrPC = width >= 600;
   const isDesktop = width >= 1024;
   const padX = isDesktop ? 32 : isTabletOrPC ? 24 : 16;

   const [sales, setSales] = useState<Sale[]>([]);
   const [searchQuery, setSearchQuery] = useState('');

   const [selectedDateFilter, setSelectedDateFilter] = useState<string>('today');
   const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string>('all');
   const [selectedStatus, setSelectedStatus] = useState<string>('completed');
   const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
   const [isSearchFocused, setIsSearchFocused] = useState(false);

   const [showDateRangeModal, setShowDateRangeModal] = useState(false);
   const [customDateRange, setCustomDateRange] = useState<{ start: Date; end: Date } | null>(null);

   const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
   const [isVoidModalOpen, setIsVoidModalOpen] = useState(false);
   const [voidReason, setVoidReason] = useState('');
   const [isProcessing, setIsProcessing] = useState(false);

   const [editingSale, setEditingSale] = useState<Sale | null>(null);
   const [isResyncing, setIsResyncing] = useState(false);

   const selectedSaleBs = selectedSale
      ? getSaleBsAmounts(selectedSale)
      : { totalBS: 0, totalBSRef: 0 };

   useEffect(() => {
      const unsub = subscribeToSales(setSales, { limit: 1000 });
      return () => unsub();
   }, []);

   const filteredSales = useMemo(() => {
      const today = getStartOfDay();
      const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);

      const startOfWeek = getStartOfWeek();
      const startOfNextWeek = new Date(startOfWeek); startOfNextWeek.setDate(startOfNextWeek.getDate() + 7);
      const startOfLastWeek = new Date(startOfWeek); startOfLastWeek.setDate(startOfLastWeek.getDate() - 7);

      const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
      const firstOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);

      return sales
         .filter((sale) => {
            const queryLower = searchQuery.toLowerCase().trim();
            const matchesQuery =
               !queryLower ||
               (sale.receiptNumber && sale.receiptNumber.toLowerCase().includes(queryLower)) ||
               (sale.customerName && sale.customerName.toLowerCase().includes(queryLower)) ||
               (sale.sellerName && sale.sellerName.toLowerCase().includes(queryLower)) ||
               (sale.customerPhone && sale.customerPhone.includes(queryLower)) ||
               (sale.notes && sale.notes.toLowerCase().includes(queryLower)) ||
               (sale.items &&
                  sale.items.some(
                     (item) =>
                        (item.productCode && item.productCode.toLowerCase().includes(queryLower)) ||
                        (item.productId && item.productId.toLowerCase().includes(queryLower))
                  ));

            const matchesPayment =
               selectedPaymentMethod === 'all' || sale.paymentMethod === selectedPaymentMethod;
            const matchesStatus = selectedStatus === 'all' || sale.status === selectedStatus;

            let matchesDate = true;
            if (selectedDateFilter !== 'all') {
               const saleDate = getSaleDate(sale.createdAt);

               if (selectedDateFilter === 'today') {
                  matchesDate = saleDate >= today;
               } else if (selectedDateFilter === 'yesterday') {
                  matchesDate = saleDate >= yesterday && saleDate < today;
               } else if (selectedDateFilter === 'week') {
                  matchesDate = saleDate >= startOfWeek && saleDate < startOfNextWeek;
               } else if (selectedDateFilter === 'lastWeek') {
                  matchesDate = saleDate >= startOfLastWeek && saleDate < startOfWeek;
               } else if (selectedDateFilter === 'month') {
                  matchesDate = saleDate >= firstOfMonth;
               } else if (selectedDateFilter === 'lastMonth') {
                  matchesDate = saleDate >= firstOfLastMonth && saleDate < firstOfMonth;
               } else if (selectedDateFilter === 'custom' && customDateRange) {
                  matchesDate = saleDate >= customDateRange.start && saleDate <= customDateRange.end;
               }
            }

            return matchesQuery && matchesPayment && matchesStatus && matchesDate;
         })
         .sort((a, b) => getSaleDate(b.createdAt).getTime() - getSaleDate(a.createdAt).getTime());
   }, [sales, searchQuery, selectedDateFilter, selectedPaymentMethod, selectedStatus, customDateRange]);

   const totalRevenue = useMemo(() => {
      return filteredSales
         .filter((s) => s.status !== 'voided')
         .reduce((sum, sale) => sum + (Number(sale.total) || 0), 0);
   }, [filteredSales]);

   const profitMap = useMemo(() => {
      const map = new Map<string, { profit: number; determined: boolean }>();
      filteredSales.forEach((s) => {
         if (s.status === 'voided') return;
         map.set(s.id, calculateSaleProfit(s));
      });
      return map;
   }, [filteredSales]);

   const totalProfit = useMemo(() => {
      let total = 0;
      let allDetermined = true;
      profitMap.forEach((v) => {
         total += v.profit;
         if (!v.determined) allDetermined = false;
      });
      return { total, allDetermined };
   }, [profitMap]);

   const activeSalesCount = filteredSales.filter((s) => s.status !== 'voided').length;

   const handlePrintReceipt = async (sale: Sale) => {
      const itemsHtml = (sale.items || [])
         .map((item) => {
            const quantity = Number(item.quantity) || 0;
            const effectiveUnit = getEffectiveItemPriceUSD(item, sale);
            const effectiveTotal = effectiveUnit * quantity;
            const unitRef = Number(item.unitPriceBSRef);
            const totalRef = Number(item.totalBSRef);
            const refHtml =
               sale.isFullBsPayment && (unitRef > 0 || totalRef > 0)
                  ? `<small>Ref. €: ${
                       unitRef > 0 ? `€${escapeHtml(safeFixed(unitRef))} /u` : ''
                    }${
                       unitRef > 0 && totalRef > 0 ? ' · ' : ''
                    }${
                       totalRef > 0 ? `€${escapeHtml(safeFixed(totalRef))} total` : ''
                    }</small><br/>`
                  : '';
            return `
            <tr>
              <td style="padding: 6px 0; border-bottom: 1px dashed #ccc;">
                 ${escapeHtml(item.brand)} - ${escapeHtml(item.name)}<br/>
                 <small>Ref: ${escapeHtml(item.productCode || item.productId)} | ${escapeHtml(item.color)} | Talla ${escapeHtml(item.size)}</small><br/>
                 <small>${escapeHtml(String(quantity))} x $${escapeHtml(safeFixed(effectiveUnit))}</small><br/>
                 ${refHtml}
              </td>
              <td style="text-align: right; vertical-align: bottom; border-bottom: 1px dashed #ccc; padding-bottom: 6px;">
                 $${escapeHtml(safeFixed(effectiveTotal))}
              </td>
            </tr>
          `;
         })
         .join('');

      const formattedDate = formatDateTime(sale.createdAt, 'long');
      const receiptNumber = sale.receiptNumber || (sale.id ? sale.id.slice(-6) : 'S/N');

      const notesHtml = sale.notes && sale.notes.trim().length > 0
         ? `
            <div style="margin: 8px 0; padding: 8px; border: 1px solid #fde68a; background: #fffbeb; border-radius: 4px;">
              <div style="font-weight: bold; font-size: 10px; color: #b45309; text-transform: uppercase; letter-spacing: 0.5px;">Notas:</div>
              <div style="margin-top: 4px; font-size: 11px; color: #78350f; white-space: pre-wrap; word-wrap: break-word;">${escapeHtml(sale.notes.trim())}</div>
            </div>
          `
         : '';

      const { totalBS, totalBSRef } = getSaleBsAmounts(sale);
      const bsBadgeHtml = sale.isFullBsPayment
         ? '<div class="center bold" style="margin: 4px 0; padding: 4px; border: 1px solid #4338CA; color: #4338CA;">PAGO TOTAL EN BS (€)</div>'
         : '';
      const totalRowsHtml =
         sale.isFullBsPayment && totalBS > 0
            ? `
                <tr class="bold" style="font-size: 14px;"><td>TOTAL BS:</td><td class="right">Bs ${escapeHtml(safeFixed(totalBS))}</td></tr>
                <tr><td>Equivalente €:</td><td class="right">€${escapeHtml(safeFixed(totalBSRef))}</td></tr>
                <tr><td>Equivalente USD:</td><td class="right">$${escapeHtml(safeFixed(sale.total))}</td></tr>
              `
            : `
                ${totalBS > 0
                   ? `<tr><td>Equivalente Bs:</td><td class="right">Bs ${escapeHtml(safeFixed(totalBS))}</td></tr>`
                   : ''}
                <tr class="bold" style="font-size: 14px;"><td>TOTAL:</td><td class="right">$${escapeHtml(safeFixed(sale.total))}</td></tr>
              `;

      const html = `
          <html>
            <head>
              <meta charset="UTF-8">
              <title>Recibo #${escapeHtml(receiptNumber)}</title>
              <style>
                body { font-family: 'Courier New', Courier, monospace; font-size: 12px; margin: 10px; width: 280px; }
                .center { text-align: center; }
                .right { text-align: right; }
                .bold { font-weight: bold; }
                .divider { border-top: 1px dashed #000; margin: 8px 0; }
                table { width: 100%; border-collapse: collapse; }
              </style>
            </head>
            <body>
              <div class="center bold" style="font-size: 14px;">${escapeHtml(STORE_NAME.toUpperCase())}</div>
              <div class="center">Comprobante de Venta</div>
              <div class="center">#${escapeHtml(receiptNumber)}</div>
              ${bsBadgeHtml}
              <div class="divider"></div>
              <div>Fecha: ${escapeHtml(formattedDate)}</div>
              ${sale.sellerName ? `<div>Vendedor: ${escapeHtml(sale.sellerName)}</div>` : ''}
              ${sale.customerName ? `<div>Cliente: ${escapeHtml(sale.customerName)}</div>` : ''}
              ${notesHtml}
              <div class="divider"></div>
              <table>${itemsHtml}</table>
              <div class="divider"></div>
              <table>
                <tr><td>Subtotal:</td><td class="right">$${escapeHtml(safeFixed(sale.subtotal))}</td></tr>
                ${Number(sale.discount) > 0
                  ? `<tr><td>Descuento:</td><td class="right">-$${escapeHtml(safeFixed(sale.discount))}</td></tr>`
                  : ''
                }
                ${totalRowsHtml}
                <tr><td>Método:</td><td class="right">${escapeHtml((sale.paymentMethod || '').replace('_', ' ').toUpperCase())}</td></tr>
              </table>
              <div class="divider"></div>
              <div class="center bold">¡Gracias por su compra!</div>
              ${sale.status === 'voided' ? '<div class="center bold" style="margin-top:10px; color:red;">--- ANULADO ---</div>' : ''}
              <script>
                window.onload = function() { setTimeout(function() { try { window.print(); } catch (e) {} }, 250); };
              </script>
            </body>
          </html>
        `;

      const opened = await openPrintWindow(html);
      if (!opened) {
         showAlert(
            'No se pudo imprimir',
            'Habilita las ventanas emergentes del navegador e inténtalo de nuevo.'
         );
      }
   };

   const handleShareWhatsApp = (sale: Sale) => {
      const formattedDate = formatDateTime(sale.createdAt, 'short');
      let message = `🧾 *COMPROBANTE DE COMPRA*\n`;
      message += `🏢 *${STORE_NAME.toUpperCase()}*\n`;
      message += `*Recibo:* #${sale.receiptNumber}\n`;
      message += `*Fecha:* ${formattedDate}\n`;
      if (sale.customerName) message += `*Cliente:* ${sale.customerName}\n`;
      if (sale.isFullBsPayment) message += `*PAGO TOTAL EN BS (€)*\n`;
      message += `----------------------------\n`;

      (sale.items || []).forEach((item) => {
         const quantity = Number(item.quantity) || 0;
         const effectiveUnit = getEffectiveItemPriceUSD(item, sale);
         const effectiveTotal = effectiveUnit * quantity;
         const unitRef = Number(item.unitPriceBSRef);
         const totalRef = Number(item.totalBSRef);
         message += `• *${item.brand} - ${item.name}*\n  Ref: ${item.productCode || item.productId}\n  ${item.color}, Talla ${item.size}\n  Cant: ${quantity} x $${safeFixed(effectiveUnit)} = *$${safeFixed(effectiveTotal)}*\n`;
         if (sale.isFullBsPayment && (unitRef > 0 || totalRef > 0)) {
            message += `  Ref. €:${unitRef > 0 ? ` €${safeFixed(unitRef)} /u` : ''}${
               unitRef > 0 && totalRef > 0 ? ' ·' : ''
            }${totalRef > 0 ? ` €${safeFixed(totalRef)} total` : ''}\n`;
         }
         message += `\n`;
      });

      const { totalBS, totalBSRef } = getSaleBsAmounts(sale);
      message += `----------------------------\n`;
      if (Number(sale.discount) > 0) message += `*Descuento:* -$${safeFixed(sale.discount)}\n`;
      if (sale.notes && sale.notes.trim().length > 0) {
         message += `📝 *Notas:* ${sale.notes.trim()}\n`;
      }
      if (sale.isFullBsPayment && totalBS > 0) {
         message += `*TOTAL BS:* *Bs ${safeFixed(totalBS)}*\n`;
         message += `*TOTAL € (ref):* *€${safeFixed(totalBSRef)}*\n`;
         message += `*TOTAL USD equivalente:* *$${safeFixed(sale.total)}*\n`;
      } else {
         message += `*TOTAL CANCELADO:* *$${safeFixed(sale.total)}*\n`;
      }
      message += `*Método de Pago:* ${(sale.paymentMethod || '').replace('_', ' ').toUpperCase()}\n\n`;
      message += `¡Gracias por elegirnos! 🛍️`;

      const cleanPhone = (sale.customerPhone || '').replace(/[^0-9]/g, '');
      const url = cleanPhone
         ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`
         : `https://wa.me/?text=${encodeURIComponent(message)}`;

      void openExternalLink(url);
   };

   const handleConfirmVoid = async () => {
      if (!selectedSale) return;
      if (!isOwner) {
         showAlert('Permiso denegado', 'Solo el dueño puede anular ventas.');
         setIsVoidModalOpen(false);
         return;
      }
      setIsProcessing(true);
      try {
         await voidSale(selectedSale, voidReason);
         setIsVoidModalOpen(false);
         setSelectedSale(null);
         setVoidReason('');
         showAlert('Éxito', 'La venta ha sido anulada y el stock ha retornado al inventario.');
      } catch (error: any) {
         showAlert('Error', error?.message || 'No se pudo anular la venta. Inténtelo de nuevo.');
      } finally {
         setIsProcessing(false);
      }
   };

   const handleResyncSaleProfit = (sale: Sale) => {
      if (!isOwner) {
         showAlert('Permiso denegado', 'Solo el dueño puede resincronizar ganancias.');
         return;
      }
      if (isResyncing || !sale.id) return;

      const actorUid = auth?.currentUser?.uid || '';
      if (!actorUid) {
         showAlert('Sesión no válida', 'Inicia sesión de nuevo para continuar.');
         return;
      }

      showConfirm(
         'Resincronizar Ganancia',
         `Se actualizará el costo de compra de las líneas de la venta #${sale.receiptNumber} ` +
         'usando el costo vigente en productos. Las prendas que ya no existan o estén eliminadas ' +
         'se conservarán sin cambios y se reportarán al final. ¿Continuar?',
         async () => {
            setIsResyncing(true);
            try {
               const result = await resyncSingleSaleProfit(sale.id as string, actorUid);

               let message =
                  `${result.updatedItems} línea(s) actualizada(s) con el costo vigente.\n` +
                  `Ganancia neta: $${safeFixed(result.profit)} · Margen: ${safeFixed(result.margin)}%` +
                  `${result.determined ? '' : ' (parcial: hay líneas sin costo)'}.`;

               if (result.skippedProducts.length > 0) {
                  message +=
                     '\n\n⚠️ Prendas omitidas (no existen o están eliminadas):\n' +
                     result.skippedProducts
                        .map((item) => `• [${item.code}] ${item.name}${item.occurrences > 1 ? ` (${item.occurrences}×)` : ''}`)
                        .join('\n');
               } else {
                  message += '\n\nTodas las prendas de esta venta siguen existiendo.';
               }

               showAlert('Resincronización completada', message);
            } catch (error: any) {
               showAlert('Error', error?.message || 'No se pudo resincronizar la ganancia.');
            } finally {
               setIsResyncing(false);
            }
         }
      );
   };

   return (
      <View style={styles.container}>
         {/* HEADER */}
         <View style={styles.header}>
            <View style={[styles.headerInner, { paddingHorizontal: padX }]}>
               <View style={styles.headerLeft}>
                  <View style={styles.headerIconBox}>
                     <Receipt size={22} color={T.onBar} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                     <Text style={[styles.headerTitle, mobile && styles.headerTitleMobile]} numberOfLines={1}>
                        Historial de Ventas
                     </Text>
                     <Text style={styles.headerSubtitle} numberOfLines={1}>Monitor de ingresos y recibos</Text>
                  </View>
               </View>

               <View style={styles.metricsContainer}>
                  <View style={styles.metricBox}>
                     <Text style={styles.metricLabel} numberOfLines={1}>Ingresos · {activeSalesCount}</Text>
                     <Text style={styles.metricValue} numberOfLines={1}>${safeFixed(totalRevenue)}</Text>
                  </View>
                  {isOwner && totalProfit.total !== 0 && (
                     <View style={[styles.metricBox, styles.metricBoxProfit]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                           <TrendingUp size={10} color="#A7F3D0" />
                           <Text style={styles.metricLabel} numberOfLines={1}>Ganancia</Text>
                        </View>
                        <Text style={[styles.metricValue, { color: '#A7F3D0' }]} numberOfLines={1}>
                           ${safeFixed(totalProfit.total)}
                           {!totalProfit.allDetermined && <Text style={{ fontSize: 12 }}>*</Text>}
                        </Text>
                     </View>
                  )}
               </View>
            </View>
         </View>

         {/* FILTROS */}
         <View style={styles.filterSection}>
            <View style={[styles.filterInner, { paddingHorizontal: padX }]}>
               <View style={styles.searchRow}>
                  <View style={[styles.searchBar, isSearchFocused && styles.searchBarFocused]}>
                     <Search size={18} color={isSearchFocused ? T.ink : T.inkMute} />
                     <TextInput
                        style={styles.searchInput}
                        placeholder="Buscar recibo, cliente o ref..."
                        placeholderTextColor={T.inkMute}
                        value={searchQuery}
                        onChangeText={setSearchQuery}
                        onFocus={() => setIsSearchFocused(true)}
                        onBlur={() => setIsSearchFocused(false)}
                     />
                     {searchQuery ? (
                        <P onPress={() => setSearchQuery('')}>
                           <X size={18} color={T.inkMute} />
                        </P>
                     ) : null}
                  </View>
                  <P
                     style={[styles.filterToggleBtn, showAdvancedFilters && styles.filterToggleBtnActive]}
                     onPress={() => setShowAdvancedFilters(!showAdvancedFilters)}
                  >
                     <Filter size={18} color={showAdvancedFilters ? T.onSolid : T.ink} />
                  </P>
               </View>

               <View style={styles.dateFilterRow}>
                  <CalendarDays size={14} color={T.inkMute} style={{ marginRight: 8 }} />
                  <ScrollView
                     horizontal
                     showsHorizontalScrollIndicator={false}
                     style={styles.chipsScroll}
                     contentContainerStyle={{ gap: 6 }}
                  >
                     <FilterChip
                        label="Hoy"
                        isActive={selectedDateFilter === 'today'}
                        onPress={() => setSelectedDateFilter('today')}
                     />
                     <FilterChip
                        label="Ayer"
                        isActive={selectedDateFilter === 'yesterday'}
                        onPress={() => setSelectedDateFilter('yesterday')}
                     />
                     <FilterChip
                        label="Semana"
                        isActive={selectedDateFilter === 'week'}
                        onPress={() => setSelectedDateFilter('week')}
                     />
                     <FilterChip
                        label="Sem. Pasada"
                        isActive={selectedDateFilter === 'lastWeek'}
                        onPress={() => setSelectedDateFilter('lastWeek')}
                     />
                     <FilterChip
                        label="Mes"
                        isActive={selectedDateFilter === 'month'}
                        onPress={() => setSelectedDateFilter('month')}
                     />
                     <FilterChip
                        label="Mes Pasado"
                        isActive={selectedDateFilter === 'lastMonth'}
                        onPress={() => setSelectedDateFilter('lastMonth')}
                     />
                     <FilterChip
                        label="Todas"
                        isActive={selectedDateFilter === 'all'}
                        onPress={() => setSelectedDateFilter('all')}
                     />
                     <P
                        style={[styles.chip, selectedDateFilter === 'custom' && styles.chipActive]}
                        onPress={() => setShowDateRangeModal(true)}
                     >
                        <Text style={[styles.chipText, selectedDateFilter === 'custom' && styles.chipTextActive]} numberOfLines={1}>
                           Rango
                           {selectedDateFilter === 'custom' && customDateRange
                              ? ` (${formatDateShort(customDateRange.start)})`
                              : ''}
                        </Text>
                     </P>
                  </ScrollView>
               </View>

               {showAdvancedFilters && (
                  <View style={styles.advancedFiltersContainer}>
                     <View style={styles.filterGroup}>
                        <View style={styles.filterIconLabel}>
                           <DollarSign size={14} color={T.inkSoft} />
                           <Text style={styles.filterRowTitle} numberOfLines={1}>Pago</Text>
                        </View>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                           <FilterChip label="Todos" isActive={selectedPaymentMethod === 'all'} onPress={() => setSelectedPaymentMethod('all')} />
                           <FilterChip label="Pago Móvil" isActive={selectedPaymentMethod === 'pago_movil'} onPress={() => setSelectedPaymentMethod('pago_movil')} />
                           <FilterChip label="Binance" isActive={selectedPaymentMethod === 'binance'} onPress={() => setSelectedPaymentMethod('binance')} />
                           <FilterChip label="Zelle" isActive={selectedPaymentMethod === 'zelle'} onPress={() => setSelectedPaymentMethod('zelle')} />
                           <FilterChip label="Efectivo" isActive={selectedPaymentMethod === 'efectivo'} onPress={() => setSelectedPaymentMethod('efectivo')} />
                           <FilterChip label="Transf." isActive={selectedPaymentMethod === 'transferencia'} onPress={() => setSelectedPaymentMethod('transferencia')} />
                           <FilterChip label="Mixto" isActive={selectedPaymentMethod === 'mixto'} onPress={() => setSelectedPaymentMethod('mixto')} />
                        </ScrollView>
                     </View>

                     <View style={styles.filterGroup}>
                        <View style={styles.filterIconLabel}>
                           <FileText size={14} color={T.inkSoft} />
                           <Text style={styles.filterRowTitle} numberOfLines={1}>Estado</Text>
                        </View>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                           <FilterChip label="Completadas" isActive={selectedStatus === 'completed'} onPress={() => setSelectedStatus('completed')} />
                           <FilterChip label="Anuladas" isActive={selectedStatus === 'voided'} onPress={() => setSelectedStatus('voided')} />
                           <FilterChip label="Todas" isActive={selectedStatus === 'all'} onPress={() => setSelectedStatus('all')} />
                        </ScrollView>
                     </View>
                  </View>
               )}
            </View>
         </View>

         {/* LISTA RESPONSIVE */}
         <FlatList
            data={filteredSales}
            keyExtractor={(item) => item.id || item.receiptNumber || 'sale'}
            contentContainerStyle={[
               styles.listContent,
               { paddingHorizontal: padX },
               filteredSales.length === 0 && styles.emptyListContainer,
            ]}
            numColumns={isDesktop ? 2 : 1}
            key={isDesktop ? 'grid-2' : 'list-1'}
            columnWrapperStyle={isDesktop ? { gap: 12 } : undefined}
            renderItem={({ item }) => {
               const isVoided = item.status === 'voided';
               const hasNotes = !!(item.notes && item.notes.trim().length > 0);
               return (
                  <P
                     style={[styles.saleCard, isDesktop && styles.saleCardDesktop, isVoided && styles.saleCardVoided]}
                     onPress={() => setSelectedSale(item)}
                  >
                     <View style={styles.saleHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                           <View style={[styles.iconWrapper, isVoided && styles.iconWrapperVoided]}>
                              <Banknote size={16} color={isVoided ? '#DC2626' : T.ink} />
                           </View>
                           <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={[styles.receiptNum, isVoided && styles.textMuted]} numberOfLines={1}>
                                 #{item.receiptNumber}
                              </Text>
                              <Text style={styles.metaText} numberOfLines={1}>
                                 {formatDateTime(item.createdAt, 'short')}
                              </Text>
                           </View>
                        </View>

                        <View style={{ alignItems: 'flex-end' }}>
                           <Text style={[styles.saleTotal, isVoided && styles.textMuted]} numberOfLines={1}>
                              ${safeFixed(item.total)}
                           </Text>
                           {isOwner && !isVoided && profitMap.get(item.id) && (
                              <Text style={styles.saleProfitSmall} numberOfLines={1}>
                                 Ganancia: ${safeFixed(profitMap.get(item.id)!.profit)}
                                 {!profitMap.get(item.id)!.determined && '*'}
                              </Text>
                           )}
                           {isVoided ? (
                              <View style={styles.statusPillVoided}>
                                 <Text style={styles.statusPillVoidedText} numberOfLines={1}>ANULADA</Text>
                              </View>
                           ) : item.editHistory && item.editHistory.length > 0 ? (
                              <View style={styles.statusPillEdited}>
                                 <Text style={styles.statusPillEditedText} numberOfLines={1}>EDITADA</Text>
                              </View>
                           ) : (
                              <View style={styles.statusPillCompleted}>
                                 <Text style={styles.statusPillCompletedText} numberOfLines={1}>COMPLETADA</Text>
                              </View>
                           )}
                        </View>
                     </View>

                     <View style={styles.saleDetailsDivider} />

                     <View style={styles.saleMetaRow}>
                        {item.sellerName && (
                           <View style={styles.metaInline}>
                              <User size={12} color={T.inkMute} />
                              <Text style={styles.metaText} numberOfLines={1}>{item.sellerName}</Text>
                           </View>
                        )}
                        {item.customerName && (
                           <View style={styles.metaInline}>
                              <Text style={styles.customerText} numberOfLines={1}>
                                 👤 {item.customerName}
                              </Text>
                           </View>
                        )}
                        {hasNotes && (
                           <View style={styles.notesBadge}>
                              <FileText size={10} color="#B45309" />
                              <Text style={styles.notesBadgeText} numberOfLines={1}>NOTAS</Text>
                           </View>
                        )}
                        {item.isFullBsPayment && (
                           <View style={styles.bsBadge}>
                              <Text style={styles.bsBadgeText} numberOfLines={1}>
                                 PAGO TOTAL EN BS (€)
                              </Text>
                           </View>
                        )}
                        <View style={styles.paymentTag}>
                           <Text style={styles.paymentTagText} numberOfLines={1}>
                              {(item.paymentMethod || '').replace('_', ' ').toUpperCase()}
                           </Text>
                        </View>
                     </View>
                  </P>
               );
            }}
            ListEmptyComponent={
               <View style={styles.emptyContainer}>
                  <FileText size={44} color={T.inkMute} />
                  <Text style={styles.emptyTitle}>Sin ventas para este filtro</Text>
                  <Text style={styles.emptySubtitle}>
                     Ajusta las fechas o el método de búsqueda para encontrar lo que necesitas.
                  </Text>
               </View>
            }
         />

         <DateRangePickerModal
            visible={showDateRangeModal}
            initialRange={customDateRange}
            onClose={() => setShowDateRangeModal(false)}
            onApply={(range) => {
               setCustomDateRange(range);
               setSelectedDateFilter('custom');
               setShowDateRangeModal(false);
            }}
         />

         {/* MODAL DETALLE DE VENTA */}
         <Modal visible={!!selectedSale && !isVoidModalOpen} transparent animationType="slide">
            {selectedSale && (
               <View style={styles.modalOverlay}>
                  <View style={[styles.modalCard, isTabletOrPC && { maxWidth: 540 }]}>
                     <View style={styles.modalHeader}>
                        <Text style={styles.modalTitle} numberOfLines={1}>Detalle del Comprobante</Text>
                        <P onPress={() => setSelectedSale(null)}>
                           <X size={20} color={T.onBar} />
                        </P>
                     </View>

                     <ScrollView style={{ padding: 16 }} keyboardShouldPersistTaps="handled">
                        {selectedSale.status === 'voided' && (
                           <View style={styles.voidedAlertBox}>
                              <AlertTriangle size={16} color="#DC2626" style={{ marginRight: 8 }} />
                              <Text style={styles.voidedAlertText}>
                                 Esta venta fue anulada y el stock fue restablecido.
                              </Text>
                           </View>
                        )}

                        <View style={styles.ticketBox}>
                           <View style={styles.ticketHeader}>
                              <Text style={styles.ticketMainTitle} numberOfLines={1}>{STORE_NAME.toUpperCase()}</Text>
                              <Text style={styles.ticketNumber} numberOfLines={1}>#{selectedSale.receiptNumber}</Text>
                              <Text style={styles.ticketMeta} numberOfLines={1}>
                                 {formatDateTime(selectedSale.createdAt, 'long')}
                              </Text>
                           </View>

                           {selectedSale.isFullBsPayment && (
                              <View style={[styles.bsBadge, styles.bsBadgeTicket]}>
                                 <Text style={styles.bsBadgeText}>PAGO TOTAL EN BS (€)</Text>
                              </View>
                           )}

                           {(selectedSale.sellerName || selectedSale.customerName) && (
                              <>
                                 <View style={styles.divider} />
                                 {selectedSale.sellerName && (
                                    <View style={styles.ticketRow}>
                                       <Text style={styles.ticketLabel} numberOfLines={1}>Vendedor:</Text>
                                       <Text style={styles.ticketVal} numberOfLines={1}>{selectedSale.sellerName}</Text>
                                    </View>
                                 )}
                                 {selectedSale.customerName && (
                                    <View style={styles.ticketRow}>
                                       <Text style={styles.ticketLabel} numberOfLines={1}>Cliente:</Text>
                                       <Text style={styles.ticketVal} numberOfLines={1}>{selectedSale.customerName}</Text>
                                    </View>
                                 )}
                              </>
                           )}

                           {selectedSale.notes && selectedSale.notes.trim().length > 0 && (
                              <View style={styles.notesBlock}>
                                 <Text style={styles.notesLabel}>Notas</Text>
                                 <Text style={styles.notesText}>{selectedSale.notes}</Text>
                              </View>
                           )}

                           <View style={styles.divider} />

                           <Text style={styles.itemsTitle} numberOfLines={1}>
                              Detalle de Artículos ({selectedSale.items.length}):
                           </Text>

                           {(selectedSale.items || []).map((item, idx) => {
                              const quantity = Number(item.quantity) || 0;
                              const effectiveUnit = getEffectiveItemPriceUSD(item, selectedSale);
                              const effectiveTotal = effectiveUnit * quantity;
                              const unitRef = Number(item.unitPriceBSRef);
                              const totalRef = Number(item.totalBSRef);
                              const hasRef =
                                 selectedSale.isFullBsPayment && (unitRef > 0 || totalRef > 0);
                              return (
                                 <View key={idx} style={styles.itemRow}>
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                       <Text style={styles.itemName} numberOfLines={2}>
                                          {item.brand} - {item.name}
                                       </Text>
                                       <Text style={styles.itemSpec} numberOfLines={1}>
                                          Ref: {item.productCode || item.productId}
                                       </Text>
                                       <Text style={styles.itemSpec} numberOfLines={1}>
                                          {item.color} • Talla: {item.size}
                                       </Text>
                                       <Text style={styles.itemSpec} numberOfLines={1}>
                                          {quantity} x ${safeFixed(effectiveUnit)}
                                       </Text>
                                       {hasRef && (
                                          <Text style={styles.itemRef} numberOfLines={1}>
                                             {unitRef > 0 ? `€${safeFixed(unitRef)} ref/u` : ''}
                                             {unitRef > 0 && totalRef > 0 ? ' · ' : ''}
                                             {totalRef > 0 ? `€${safeFixed(totalRef)} ref` : ''}
                                          </Text>
                                       )}
                                    </View>
                                    <Text style={styles.itemSubtotal} numberOfLines={1}>
                                       ${safeFixed(effectiveTotal)}
                                    </Text>
                                 </View>
                              );
                           })}

                           <View style={styles.divider} />

                           <View style={styles.ticketRow}>
                              <Text style={styles.ticketLabel} numberOfLines={1}>Subtotal:</Text>
                              <Text style={styles.ticketVal} numberOfLines={1}>${safeFixed(selectedSale.subtotal)}</Text>
                           </View>
                           {Number(selectedSale.discount) > 0 && (
                              <View style={styles.ticketRow}>
                                 <Text style={styles.ticketLabel} numberOfLines={1}>Descuento:</Text>
                                 <Text style={[styles.ticketVal, { color: '#DC2626' }]} numberOfLines={1}>
                                    -${safeFixed(selectedSale.discount)}
                                 </Text>
                              </View>
                           )}
                           <View style={styles.ticketRow}>
                              <Text style={styles.ticketLabel} numberOfLines={1}>Método de Pago:</Text>
                              <Text style={styles.ticketVal} numberOfLines={1}>
                                 {(selectedSale.paymentMethod || '').replace('_', ' ').toUpperCase()}
                              </Text>
                           </View>

                           <View style={styles.totalRow}>
                              <Text style={styles.totalLabel} numberOfLines={1}>TOTAL:</Text>
                              {selectedSale.isFullBsPayment && selectedSaleBs.totalBS > 0 ? (
                                 <View style={{ alignItems: 'flex-end' }}>
                                    <Text style={styles.totalValue} numberOfLines={1}>
                                       Bs {safeFixed(selectedSaleBs.totalBS)}
                                    </Text>
                                    <Text style={styles.totalSub} numberOfLines={1}>
                                       {selectedSaleBs.totalBSRef > 0
                                          ? `€${safeFixed(selectedSaleBs.totalBSRef)} · `
                                          : ''}
                                       ≈ ${safeFixed(selectedSale.total)} USD
                                    </Text>
                                 </View>
                              ) : (
                                 <Text style={styles.totalValue} numberOfLines={1}>
                                    ${safeFixed(selectedSale.total)}
                                 </Text>
                              )}
                           </View>

                           {(selectedSale.eurToBsRate || selectedSale.usdToBsRate || selectedSaleBs.totalBS > 0) && (
                              <View style={styles.ratesBox}>
                                 <Text style={styles.ratesBoxTitle}>Tasas aplicadas</Text>
                                 {Number(selectedSale.eurToBsRate) > 0 && (
                                    <View style={styles.ratesRow}>
                                       <Text style={styles.ratesLabel}>EUR → Bs:</Text>
                                       <Text style={styles.ratesValue}>{safeFixed(selectedSale.eurToBsRate, 4)}</Text>
                                    </View>
                                 )}
                                 {Number(selectedSale.usdToBsRate) > 0 && (
                                    <View style={styles.ratesRow}>
                                       <Text style={styles.ratesLabel}>USD → Bs:</Text>
                                       <Text style={styles.ratesValue}>{safeFixed(selectedSale.usdToBsRate, 4)}</Text>
                                    </View>
                                 )}
                                 {selectedSaleBs.totalBS > 0 && (
                                    <View style={styles.ratesRow}>
                                       <Text style={styles.ratesLabel}>Total Bs:</Text>
                                       <Text style={[styles.ratesValue, { color: '#7C3AED' }]}>
                                          Bs {safeFixed(selectedSaleBs.totalBS)}
                                       </Text>
                                    </View>
                                 )}
                                 {selectedSaleBs.totalBSRef > 0 && (
                                    <View style={styles.ratesRow}>
                                       <Text style={styles.ratesLabel}>Ref. €:</Text>
                                       <Text style={styles.ratesValue}>€{safeFixed(selectedSaleBs.totalBSRef)}</Text>
                                    </View>
                                 )}
                              </View>
                           )}
                        </View>

                        {selectedSale.editHistory && selectedSale.editHistory.length > 0 && (
                           <View style={styles.editHistoryBox}>
                              <Text style={styles.editHistoryTitle} numberOfLines={1}>Historial de Ediciones ({selectedSale.editHistory.length})</Text>
                              {selectedSale.editHistory.map((entry, idx) => (
                                 <View key={idx} style={styles.editHistoryRow}>
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                       <Text style={styles.editHistoryReason} numberOfLines={1}>{entry.reason || 'Sin motivo registrado'}</Text>
                                       <Text style={styles.editHistoryMeta} numberOfLines={1}>
                                          {formatDateTime(entry.editedAt, 'short')} · ${entry.previousTotal.toFixed(2)} → ${entry.newTotal.toFixed(2)}
                                       </Text>
                                    </View>
                                    {isOwner && entry.refundAmount > 0 && (
                                       <Text style={styles.editHistoryRefund} numberOfLines={1}>-${entry.refundAmount.toFixed(2)}</Text>
                                    )}
                                    {isOwner && entry.chargeAmount > 0 && (
                                       <Text style={styles.editHistoryCharge} numberOfLines={1}>+${entry.chargeAmount.toFixed(2)}</Text>
                                    )}
                                 </View>
                              ))}
                           </View>
                        )}
                     </ScrollView>

                     <View style={styles.modalFooter}>
                        <P style={styles.actionBtnSecondary} onPress={() => handlePrintReceipt(selectedSale)}>
                           <Printer size={16} color={T.ink} />
                           <Text style={styles.actionBtnSecondaryText} numberOfLines={1}>Imprimir</Text>
                        </P>
                        <P style={styles.actionBtnPrimary} onPress={() => handleShareWhatsApp(selectedSale)}>
                           <MessageCircle size={16} color={T.onSolid} />
                           <Text style={styles.actionBtnPrimaryText} numberOfLines={1}>WhatsApp</Text>
                        </P>
                        {selectedSale.status !== 'voided' && isOwner && (
                           <>
                              <P
                                 style={[styles.actionBtnSync, isResyncing && { opacity: 0.6 }]}
                                 onPress={() => handleResyncSaleProfit(selectedSale)}
                                 disabled={isResyncing}
                              >
                                 <RefreshCw size={16} color={T.ink} />
                                 <Text style={styles.actionBtnSyncText} numberOfLines={1}>
                                    {isResyncing ? 'Sincronizando…' : 'Resincronizar Ganancia'}
                                 </Text>
                              </P>
                              <P style={styles.actionBtnEdit} onPress={() => setEditingSale(selectedSale)}>
                                 <Pencil size={16} color={T.ink} />
                                 <Text style={styles.actionBtnEditText} numberOfLines={1}>Editar</Text>
                              </P>
                              <P style={styles.actionBtnDanger} onPress={() => setIsVoidModalOpen(true)}>
                                 <XCircle size={16} color="#DC2626" />
                                 <Text style={styles.actionBtnDangerText} numberOfLines={1}>Anular</Text>
                              </P>
                           </>
                        )}
                        {selectedSale.status !== 'voided' && !isOwner && (
                           <View style={styles.ownerOnlyNote}>
                              <Text style={styles.ownerOnlyNoteText}>
                                 Solo el dueño puede editar o anular ventas.
                              </Text>
                           </View>
                        )}
                     </View>
                  </View>
               </View>
            )}
         </Modal>

         <EditSaleModal
            sale={editingSale}
            visible={!!editingSale}
            onClose={() => setEditingSale(null)}
            onSaved={() => setSelectedSale(null)}
         />

         {/* MODAL ANULACIÓN */}
         <Modal visible={isVoidModalOpen} transparent animationType="fade">
            <View style={styles.modalOverlay}>
               <View style={styles.voidModalCard}>
                  <View style={styles.voidModalHeader}>
                     <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.voidModalTitle} numberOfLines={1}>Confirmar Anulación</Text>
                        <Text style={styles.voidModalSubtitle} numberOfLines={1}>
                           Esta acción restaura el stock al inventario
                        </Text>
                     </View>
                     <P onPress={() => setIsVoidModalOpen(false)} disabled={isProcessing}>
                        <X size={20} color={T.onBar} />
                     </P>
                  </View>

                  <View style={{ padding: 20 }}>
                     <View style={styles.voidAlertRow}>
                        <AlertTriangle size={18} color="#DC2626" />
                        <Text style={styles.voidModalText}>
                           ¿Anular la venta{' '}
                           <Text style={{ fontWeight: '800' }}>#{selectedSale?.receiptNumber}</Text>?
                        </Text>
                     </View>

                     <Text style={styles.inputLabel}>Motivo (opcional)</Text>
                     <TextInput
                        style={styles.voidInput}
                        placeholder="Ej. Cliente devolvió el producto..."
                        placeholderTextColor={T.inkMute}
                        value={voidReason}
                        onChangeText={setVoidReason}
                        editable={!isProcessing}
                     />

                     <View style={styles.voidModalFooter}>
                        <P
                           style={styles.cancelVoidBtn}
                           onPress={() => setIsVoidModalOpen(false)}
                           disabled={isProcessing}
                        >
                           <Text style={styles.cancelVoidText} numberOfLines={1}>Cancelar</Text>
                        </P>
                        <P
                           style={[styles.confirmVoidBtn, isProcessing && { opacity: 0.7 }]}
                           onPress={handleConfirmVoid}
                           disabled={isProcessing}
                        >
                           <Text style={styles.confirmVoidText} numberOfLines={1}>
                              {isProcessing ? 'Anulando...' : 'Sí, Anular'}
                           </Text>
                        </P>
                     </View>
                  </View>
               </View>
            </View>
         </Modal>
      </View>
   );
};

const styles = StyleSheet.create({
   container: { flex: 1, backgroundColor: T.bg },
   pressed: { transform: [{ scale: 0.97 }], opacity: 0.85 },

   header: {
      backgroundColor: T.bar,
      width: '100%',
   },
   headerInner: {
      width: '100%',
      maxWidth: MAX,
      alignSelf: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 18,
      gap: 12,
      flexWrap: 'wrap',
   },
   headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 200 },
   headerIconBox: {
      width: 44,
      height: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.3)',
      backgroundColor: 'rgba(255,255,255,0.08)',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
   },
   headerTitle: {
      ...display,
      fontSize: 26,
      lineHeight: 26,
      fontWeight: '800',
      color: T.onBar,
      textTransform: 'uppercase',
   },
   headerTitleMobile: { fontSize: 22, lineHeight: 22 },
   headerSubtitle: { fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 4 },

   metricsContainer: { flexDirection: 'row', gap: 8 },
   metricBox: {
      backgroundColor: 'rgba(255,255,255,0.08)',
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.25)',
      alignItems: 'flex-end',
   },
   metricLabel: {
      fontSize: 10,
      color: 'rgba(255,255,255,0.65)',
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
   },
   metricValue: {
      ...display,
      fontSize: 22,
      lineHeight: 22,
      fontWeight: '800',
      color: T.onBar,
      marginTop: 2,
   },

   filterSection: {
      backgroundColor: T.surface,
      borderBottomWidth: 1,
      borderBottomColor: T.line,
      zIndex: 10,
      width: '100%',
   },
   filterInner: {
      width: '100%',
      maxWidth: MAX,
      alignSelf: 'center',
      paddingTop: 14,
      paddingBottom: 10,
   },
   searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
   searchBar: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: T.bg,
      borderWidth: 1,
      borderColor: T.line,
      borderRadius: 10,
      paddingHorizontal: 14,
      height: 46,
   },
   searchBarFocused: { borderColor: T.ink, borderWidth: 1.5 },
   searchInput: {
      flex: 1,
      minWidth: 0,
      fontSize: 14,
      color: T.ink,
      paddingVertical: 0,
      paddingHorizontal: 0,
      margin: 0,
      textAlignVertical: 'center',
      borderWidth: 0,
      borderColor: 'transparent',
      backgroundColor: 'transparent',
      ...(Platform.OS === 'web' ? { outlineStyle: 'none' as any } : {}),
   },
   filterToggleBtn: {
      width: 46,
      height: 46,
      borderRadius: 10,
      backgroundColor: T.bg,
      borderWidth: 1,
      borderColor: T.line,
      justifyContent: 'center',
      alignItems: 'center',
      flexShrink: 0,
   },
   filterToggleBtnActive: { backgroundColor: T.solid, borderColor: T.solid },

   dateFilterRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
   advancedFiltersContainer: {
      backgroundColor: T.bg,
      padding: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.line,
      marginTop: 10,
      gap: 10,
   },
   filterGroup: { flexDirection: 'row', alignItems: 'center' },
   filterIconLabel: { width: 68, flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
   filterRowTitle: {
      fontSize: 11,
      fontWeight: '800',
      color: T.inkMute,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
   },
   chipsScroll: { flexDirection: 'row' },

   chip: {
      backgroundColor: T.bg,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: T.line,
      flexDirection: 'row',
      alignItems: 'center',
   },
   chipActive: { backgroundColor: T.solid, borderColor: T.solid },
   chipText: { fontSize: 12, color: T.inkSoft, fontWeight: '700' },
   chipTextActive: { color: T.onSolid, fontWeight: '800' },

   listContent: {
      width: '100%',
      maxWidth: MAX,
      alignSelf: 'center',
      paddingTop: 16,
      paddingBottom: 60,
      gap: 10,
      flexGrow: 1,
   },
   emptyListContainer: { justifyContent: 'center' },
   saleCard: {
      backgroundColor: T.surface,
      borderRadius: 12,
      padding: 14,
      borderWidth: 1,
      borderColor: T.line,
      flex: 1,
      marginBottom: 0,
   },
   saleCardDesktop: {
      width: '49%',
      marginBottom: 12,
   },
   saleCardVoided: { backgroundColor: T.bg, opacity: 0.85 },
   saleHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
   iconWrapper: {
      width: 40,
      height: 40,
      borderRadius: 10,
      backgroundColor: T.bg,
      borderWidth: 1,
      borderColor: T.line,
      justifyContent: 'center',
      alignItems: 'center',
      flexShrink: 0,
   },
   iconWrapperVoided: { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
   receiptNum: {
      ...display,
      fontSize: 18,
      lineHeight: 18,
      fontWeight: '800',
      color: T.ink,
   },
   saleTotal: {
      ...display,
      fontSize: 22,
      lineHeight: 22,
      fontWeight: '800',
      color: T.ink,
   },
   textMuted: { color: T.inkMute, textDecorationLine: 'line-through' },

   statusPillCompleted: {
      marginTop: 4,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: T.line,
      backgroundColor: T.bg,
   },
   statusPillCompletedText: {
      fontSize: 9,
      fontWeight: '800',
      color: T.inkSoft,
      letterSpacing: 0.5,
   },
   statusPillVoided: {
      marginTop: 4,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: '#FCA5A5',
      backgroundColor: '#FEF2F2',
   },
   statusPillVoidedText: {
      fontSize: 9,
      fontWeight: '800',
      color: '#DC2626',
      letterSpacing: 0.5,
   },
   statusPillEdited: {
      marginTop: 4,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: '#FDE68A',
      backgroundColor: '#FFFBEB',
   },
   statusPillEditedText: { fontSize: 9, fontWeight: '800', color: '#B45309', letterSpacing: 0.5 },

   bsBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: '#C7D2FE',
      backgroundColor: '#EEF2FF',
   },
   bsBadgeText: { fontSize: 9, fontWeight: '800', color: '#4338CA', letterSpacing: 0.4 },
   bsBadgeTicket: { alignSelf: 'center', marginTop: 8, marginBottom: 6 },

   saleDetailsDivider: { height: 1, backgroundColor: T.line, marginVertical: 12 },
   saleMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
   },
   metaInline: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
   metaText: { fontSize: 12, color: T.inkMute },
   customerText: { fontSize: 12, fontWeight: '600', color: T.inkSoft },

   notesBadge: {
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
   notesBadgeText: { fontSize: 8, fontWeight: '800', color: '#B45309', letterSpacing: 0.3 },

   paymentTag: {
      backgroundColor: T.bg,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: T.line,
   },
   paymentTagText: { fontSize: 10, fontWeight: '800', color: T.inkSoft, letterSpacing: 0.3 },

   emptyContainer: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60, paddingHorizontal: 20, width: '100%' },
   emptyTitle: {
      ...display,
      fontSize: 22,
      fontWeight: '800',
      color: T.ink,
      marginTop: 12,
      textTransform: 'uppercase',
      textAlign: 'center',
   },
   emptySubtitle: {
      fontSize: 13,
      color: T.inkMute,
      textAlign: 'center',
      marginTop: 6,
      lineHeight: 18,
   },

   modalOverlay: {
      flex: 1,
      backgroundColor: T.overlay,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 16,
   },
   modalCard: {
      width: '100%',
      maxWidth: 460,
      maxHeight: '92%',
      backgroundColor: T.bg,
      borderRadius: 16,
      overflow: 'hidden',
   },
   modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 14,
      backgroundColor: T.bar,
   },
   modalTitle: {
      ...display,
      fontSize: 20,
      fontWeight: '800',
      color: T.onBar,
      textTransform: 'uppercase',
      flexShrink: 1,
   },

   voidedAlertBox: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#FEF2F2',
      borderWidth: 1,
      borderColor: '#FCA5A5',
      padding: 12,
      borderRadius: 10,
      marginBottom: 16,
   },
   voidedAlertText: { fontSize: 12, color: '#DC2626', fontWeight: '700', flex: 1 },

   ticketBox: { backgroundColor: T.surface, borderRadius: 12, padding: 16 },
   ticketHeader: { alignItems: 'center', marginBottom: 4 },
   ticketMainTitle: {
      fontSize: 11,
      fontWeight: '800',
      color: T.inkMute,
      letterSpacing: 1.2,
      textTransform: 'uppercase',
   },
   ticketNumber: {
      ...display,
      fontSize: 32,
      lineHeight: 32,
      fontWeight: '800',
      color: T.ink,
      marginVertical: 6,
   },
   ticketMeta: { fontSize: 12, color: T.inkMute },
   ticketRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
   ticketLabel: { fontSize: 13, color: T.inkSoft },
   ticketVal: { fontSize: 13, fontWeight: '700', color: T.ink },
   divider: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(0,0,0,0.3)', marginVertical: 12 },
   itemsTitle: { fontSize: 12, fontWeight: '800', color: T.inkSoft, marginBottom: 8, textTransform: 'uppercase' },
   itemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 10 },
   itemName: { fontSize: 14, fontWeight: '700', color: T.ink },
   itemSpec: { fontSize: 12, color: T.inkMute },
   itemRef: { fontSize: 11, color: '#4338CA', fontWeight: '700' },
   itemSubtotal: { fontSize: 14, fontWeight: '800', color: T.ink },

   notesBlock: {
      marginTop: 10,
      padding: 10,
      backgroundColor: '#FFFBEB',
      borderWidth: 1,
      borderColor: '#FDE68A',
      borderRadius: 8,
   },
   notesLabel: {
      fontSize: 10,
      fontWeight: '800',
      color: '#B45309',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 4,
   },
   notesText: {
      fontSize: 12,
      color: '#78350F',
      lineHeight: 17,
   },

   totalRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-end',
      marginTop: 12,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: T.line,
   },
   totalLabel: { fontSize: 13, fontWeight: '800', color: T.inkSoft, paddingBottom: 6 },
   totalValue: {
      ...display,
      fontSize: 40,
      lineHeight: 40,
      fontWeight: '800',
      color: T.ink,
   },
   totalSub: { fontSize: 12, fontWeight: '700', color: T.inkSoft, marginTop: 2 },

   ratesBox: {
      marginTop: 10,
      padding: 10,
      borderRadius: 8,
      backgroundColor: T.surface,
      borderWidth: 1,
      borderColor: T.line,
      gap: 3,
   },
   ratesBoxTitle: {
      fontSize: 10,
      fontWeight: '800',
      color: T.inkMute,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 3,
   },
   ratesRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
   ratesLabel: { fontSize: 11, color: T.inkSoft, fontWeight: '600' },
   ratesValue: { fontSize: 12, color: T.ink, fontWeight: '800' },

   modalFooter: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      padding: 12,
      backgroundColor: T.surface,
      borderTopWidth: 1,
      borderTopColor: T.line,
   },
   ownerOnlyNote: {
      flexBasis: '100%',
      paddingVertical: 6,
      paddingHorizontal: 4,
      alignItems: 'center',
   },
   ownerOnlyNoteText: {
      fontSize: 11,
      fontWeight: '700',
      color: T.inkMute,
      fontStyle: 'italic',
      textAlign: 'center',
   },
   actionBtnSecondary: {
      flexGrow: 1,
      flexBasis: '47%',
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 6,
      height: 42,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.line,
      backgroundColor: T.bg,
      paddingHorizontal: 8,
   },
   actionBtnSecondaryText: { fontSize: 13, fontWeight: '700', color: T.ink },
   actionBtnPrimary: {
      flexGrow: 1,
      flexBasis: '47%',
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 6,
      height: 42,
      borderRadius: 10,
      backgroundColor: T.solid,
      paddingHorizontal: 8,
   },
   actionBtnPrimaryText: { fontSize: 13, fontWeight: '800', color: T.onSolid },
   actionBtnDanger: {
      flexGrow: 1,
      flexBasis: '47%',
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 6,
      height: 42,
      paddingHorizontal: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: '#FCA5A5',
      backgroundColor: '#FEF2F2',
   },
   actionBtnDangerText: { fontSize: 13, fontWeight: '800', color: '#DC2626' },
   actionBtnEdit: {
      flexGrow: 1,
      flexBasis: '47%',
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 6,
      height: 42,
      paddingHorizontal: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.ink,
      backgroundColor: T.bg,
   },
   actionBtnEditText: { fontSize: 13, fontWeight: '800', color: T.ink },
   actionBtnSync: {
      flexGrow: 1,
      flexBasis: '47%',
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 6,
      height: 42,
      paddingHorizontal: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.line,
      backgroundColor: T.surface,
   },
   actionBtnSyncText: { fontSize: 12, fontWeight: '800', color: T.ink },

   voidModalCard: {
      width: '100%',
      maxWidth: 400,
      backgroundColor: T.bg,
      borderRadius: 16,
      overflow: 'hidden',
   },
   voidModalHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      padding: 16,
      backgroundColor: T.bar,
   },
   voidModalTitle: {
      ...display,
      fontSize: 22,
      lineHeight: 22,
      fontWeight: '800',
      color: T.onBar,
      textTransform: 'uppercase',
   },
   voidModalSubtitle: { fontSize: 12, color: 'rgba(255,255,255,0.65)', marginTop: 2 },
   voidAlertRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
   voidModalText: { fontSize: 14, color: T.ink, lineHeight: 20, flex: 1 },
   inputLabel: {
      fontSize: 12,
      fontWeight: '800',
      color: T.inkMute,
      marginBottom: 6,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
   },
   voidInput: {
      borderWidth: 1,
      borderColor: T.line,
      borderRadius: 10,
      paddingHorizontal: 14,
      height: 46,
      fontSize: 14,
      color: T.ink,
      backgroundColor: T.bg,
   },
   voidModalFooter: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 20 },
   cancelVoidBtn: {
      height: 44,
      paddingHorizontal: 16,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.line,
      alignItems: 'center',
      justifyContent: 'center',
   },
   cancelVoidText: { fontSize: 13, fontWeight: '700', color: T.ink },
   confirmVoidBtn: {
      height: 44,
      paddingHorizontal: 18,
      borderRadius: 10,
      backgroundColor: '#DC2626',
      alignItems: 'center',
      justifyContent: 'center',
   },
   confirmVoidText: { fontSize: 13, fontWeight: '800', color: T.onSolid },

   metricBoxProfit: { backgroundColor: 'rgba(16,185,129,0.2)', borderColor: '#10B981' },
   saleProfitSmall: { fontSize: 10, fontWeight: '700', color: '#047857', marginTop: 2 },

   editHistoryBox: { marginTop: 12, backgroundColor: T.surface, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: T.line },
   editHistoryTitle: { fontSize: 11, fontWeight: '800', color: T.inkSoft, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 },
   editHistoryRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: T.line },
   editHistoryReason: { fontSize: 12, fontWeight: '700', color: T.ink },
   editHistoryMeta: { fontSize: 10, color: T.inkMute, marginTop: 2 },
   editHistoryRefund: { fontSize: 13, fontWeight: '800', color: '#DC2626' },
   editHistoryCharge: { fontSize: 13, fontWeight: '800', color: '#047857' },
});