import React, { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import {
   View,
   Text,
   StyleSheet,
   Pressable,
   ActivityIndicator,
   Modal,
   Animated,
   useWindowDimensions,
   Platform,
} from 'react-native';
import {
   Package,
   MapPin,
   Lock,
   LogOut,
   ShoppingBag,
   BarChart3,
   Menu,
   X,
   Receipt,
   Users,
   Wifi,
   WifiOff,
   RefreshCw,
   Clock,
} from 'lucide-react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { PublicCatalogScreen } from './src/screens/PublicCatalogScreen';
import { getPendingSales, syncPendingSalesWithFirestore } from './src/services/offlineSyncService';

// ─── Code-splitting: el panel de personal se descarga solo al pedirlo ───
const LoginScreen = lazy(() =>
   import('./src/screens/LoginScreen').then((module) => ({ default: module.LoginScreen }))
);
const PinScreen = lazy(() =>
   import('./src/screens/PinScreen').then((module) => ({ default: module.PinScreen }))
);
const InventoryListScreen = lazy(() =>
   import('./src/screens/InventoryListScreen').then((module) => ({ default: module.InventoryListScreen }))
);
const ShelfMapScreen = lazy(() =>
   import('./src/screens/ShelfMapScreen').then((module) => ({ default: module.ShelfMapScreen }))
);
const SalesRegisterScreen = lazy(() =>
   import('./src/screens/SalesRegisterScreen').then((module) => ({ default: module.SalesRegisterScreen }))
);
const LayawayScreen = lazy(() =>
   import('./src/screens/LayawayScreen').then((module) => ({ default: module.LayawayScreen }))
);
const SalesHistoryScreen = lazy(() =>
   import('./src/screens/SalesHistoryScreen').then((module) => ({ default: module.SalesHistoryScreen }))
);
const SellerPerformanceScreen = lazy(() =>
   import('./src/screens/SellerPerformanceScreen').then((module) => ({ default: module.SellerPerformanceScreen }))
);
const AnalyticsDashboardScreen = lazy(() =>
   import('./src/screens/AnalyticsDashboardScreen').then((module) => ({ default: module.AnalyticsDashboardScreen }))
);
import { showConfirm, showAlert } from './src/utils/alert';
import { AlertHost } from './src/components/AlertHost';
import { SafeAreaView, SafeAreaProvider } from 'react-native-safe-area-context';
import { MONO as T, display, ease, nd, reduced } from './src/design';

// ─── Suscripciones globales (para evitar re-syncs por pantalla) ───
import { subscribeToProducts } from './src/services/productService';
import { subscribeToSellers } from './src/services/sellerService';
import { subscribeToCombos } from './src/services/comboService';
import { Product } from './src/types/inventory';
import { Seller } from './src/types/sale';
import { Combo } from './src/types/combo';

// ==========================================
// Tipos y navegación
// ==========================================
type StaffTab = 'inventory' | 'shelves' | 'sales' | 'layaways' | 'history' | 'sellers' | 'analytics';

const NAV: { id: StaffTab; label: string; Icon: any }[] = [
   { id: 'inventory', label: 'Inventario', Icon: Package },
   { id: 'shelves', label: 'Mapa Estantes', Icon: MapPin },
   { id: 'sales', label: 'Registro de Ventas', Icon: ShoppingBag },
   { id: 'layaways', label: 'Apartados', Icon: Clock },
   { id: 'history', label: 'Historial', Icon: Receipt },
   { id: 'sellers', label: 'Vendedores', Icon: Users },
   { id: 'analytics', label: 'Analíticas', Icon: BarChart3 },
];

const OWNER_ONLY_TABS: StaffTab[] = ['sellers', 'analytics'];

// ==========================================
// Persistencia de pestaña activa
// ==========================================
const NAV_STORAGE_KEY = 'jdstore.activeTab.v1';

const getStoredTab = (): StaffTab | null => {
   if (typeof window === 'undefined' || !window.localStorage) return null;
   const saved = window.localStorage.getItem(NAV_STORAGE_KEY);
   const validTabs: StaffTab[] = [
      'inventory', 'shelves', 'sales', 'layaways', 'history', 'sellers', 'analytics',
   ];
   return saved && validTabs.includes(saved as StaffTab) ? (saved as StaffTab) : null;
};

const storeTab = (tab: StaffTab) => {
   if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(NAV_STORAGE_KEY, tab);
   }
};

// ==========================================
// Persistencia de sesión desbloqueada
// ==========================================
const UNLOCK_STORAGE_KEY = 'jdstore.unlockedAt.v1';
const UNLOCK_TTL_MS = 8 * 60 * 60 * 1000;

const getStoredSession = (): boolean => {
   if (typeof window === 'undefined' || !window.localStorage) return false;
   const raw = window.localStorage.getItem(UNLOCK_STORAGE_KEY);
   if (!raw) return false;
   const ts = Number(raw);
   return Number.isFinite(ts) && Date.now() - ts < UNLOCK_TTL_MS;
};

const markSessionUnlocked = () => {
   if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(UNLOCK_STORAGE_KEY, String(Date.now()));
   }
};

const clearSessionUnlocked = () => {
   if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(UNLOCK_STORAGE_KEY);
   }
};

// ==========================================
// Botón con respuesta al presionar
// ==========================================
const P = ({ style, ...rest }: any) => (
   <Pressable {...rest} style={({ pressed }: any) => [style, pressed && styles.pressed]} />
);

const ScreenLoader = () => (
   <View style={styles.centered}>
      <ActivityIndicator size="large" color={T.onBar} />
   </View>
);

// ==========================================
// MainApp
// ==========================================
const MainApp = () => {
   const {
      user,
      appUser,
      loading,
      isLocked,
      hasPin,
      isOwner,
      unlockWithPin,
      setupPin,
      logout,
      lockSession,
   } = useAuth();

   const [showStaffPortal, setShowStaffPortal] = useState<boolean>(false);
   const [activeTab, setActiveTab] = useState<StaffTab>(() => getStoredTab() ?? 'inventory');

   // ---- Offline sync ----
   const [isOnline, setIsOnline] = useState<boolean>(true);
   const [pendingCount, setPendingCount] = useState<number>(0);
   const [isSyncing, setIsSyncing] = useState<boolean>(false);
   const [sessionUnlocked, setSessionUnlocked] = useState<boolean>(() => getStoredSession());

   // ---- Datos globales (una sola suscripción en toda la app) ----
   const [products, setProducts] = useState<Product[]>([]);
   const [sellers, setSellers] = useState<Seller[]>([]);
   const [combos, setCombos] = useState<Combo[]>([]);

   const syncingRef = useRef(false);

   // ---- Filtrado por rol ----
   const visibleNav = NAV.filter((n) => isOwner || !OWNER_ONLY_TABS.includes(n.id));
   const safeActiveTab: StaffTab =
      !isOwner && OWNER_ONLY_TABS.includes(activeTab) ? 'inventory' : activeTab;

   useEffect(() => {
      if (safeActiveTab !== activeTab) setActiveTab(safeActiveTab);
   }, [safeActiveTab, activeTab]);

   // ==========================================
   // SUSCRIPCIONES GLOBALES (solo una vez por sesión)
   // ==========================================
   useEffect(() => {
      if (!showStaffPortal) return;

      const unsubProducts = subscribeToProducts(setProducts);
      const unsubSellers = subscribeToSellers(setSellers);
      const unsubCombos = subscribeToCombos(setCombos);
      return () => {
         unsubProducts();
         unsubSellers();
         unsubCombos();
      };
   }, [showStaffPortal]);

   // ==========================================
   // SYNC OFFLINE
   // ==========================================
   const checkPendingSales = useCallback(async (): Promise<number> => {
      try {
         const pending = await getPendingSales();
         setPendingCount(pending.length);
         return pending.length;
      } catch (e) {
         console.warn('Error al verificar cola offline:', e);
         return 0;
      }
   }, []);

   const trySyncSilent = useCallback(async () => {
      if (syncingRef.current) return;
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && !navigator.onLine) return;
      const count = await checkPendingSales();
      if (count <= 0) return;
      syncingRef.current = true;
      try {
         const result = await syncPendingSalesWithFirestore();
         await checkPendingSales();
         if (result.success > 0) {
            showAlert(
               '🔄 Sincronización Automática',
               `Se enviaron ${result.success} venta${result.success === 1 ? '' : 's'} pendiente${result.success === 1 ? '' : 's'}.`
            );
         }
      } catch (e) {
         console.warn('Sync silencioso falló:', e);
      } finally {
         syncingRef.current = false;
      }
   }, [checkPendingSales]);

   const handleManualSync = useCallback(async () => {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && !navigator.onLine) {
         showAlert('Sin Conexión', 'Asegúrate de tener acceso a internet antes de sincronizar.');
         return;
      }
      if (syncingRef.current) return;
      syncingRef.current = true;
      setIsSyncing(true);
      try {
         // El sync manual sí reintenta conflictos de stock (p. ej. tras reponer).
         const result = await syncPendingSalesWithFirestore(undefined, { retryConflicts: true });
         await checkPendingSales();
         if (result.success > 0 && result.failed === 0) {
            showAlert('Sincronización Completada', `Se sincronizaron ${result.success} ventas con éxito.`);
         } else if (result.success > 0 && result.failed > 0) {
            showAlert('Sincronización Parcial', `${result.success} enviadas, ${result.failed} fallaron.`);
         } else if (result.failed > 0) {
            const conflictDetail = result.conflicts.length > 0
               ? `\n\nConflictos de stock:\n${result.conflicts
                    .slice(0, 3)
                    .map((conflict) => `#${conflict.receiptNumber}: ${conflict.reason}`)
                    .join('\n')}`
               : '';
            showAlert(
               'Sincronización Fallida',
               `${result.failed} ventas no pudieron enviarse.${conflictDetail}`
            );
         } else {
            showAlert('Todo al Día', 'No hay ventas pendientes por sincronizar.');
         }
      } catch (e: any) {
         showAlert('Error de Sincronización', e?.message || 'Ocurrió un error inesperado.');
      } finally {
         syncingRef.current = false;
         setIsSyncing(false);
      }
   }, [checkPendingSales]);

   // Sync al arrancar
   useEffect(() => {
      const t = setTimeout(async () => {
         await checkPendingSales();
         trySyncSilent();
      }, 2500);
      return () => clearTimeout(t);
   }, [checkPendingSales, trySyncSilent]);

   // Retry cada 60s mientras haya pendientes
   useEffect(() => {
      if (pendingCount <= 0) return;
      const id = setInterval(() => trySyncSilent(), 60_000);
      return () => clearInterval(id);
   }, [pendingCount, trySyncSilent]);

   // Listeners web
   useEffect(() => {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
         setIsOnline(navigator.onLine);
         const handleOnline = async () => {
            setIsOnline(true);
            await checkPendingSales();
            trySyncSilent();
         };
         const handleOffline = () => setIsOnline(false);
         const handleVisibility = () => {
            if (document.visibilityState === 'visible') {
               checkPendingSales();
               trySyncSilent();
            }
         };
         window.addEventListener('online', handleOnline);
         window.addEventListener('offline', handleOffline);
         document.addEventListener('visibilitychange', handleVisibility);
         return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            document.removeEventListener('visibilitychange', handleVisibility);
         };
      }
   }, [checkPendingSales, trySyncSilent]);

   // Persistir tab activo
   useEffect(() => {
      if (user && hasPin && !isLocked) storeTab(safeActiveTab);
   }, [safeActiveTab, user, hasPin, isLocked]);

   // Expiración de la sesión desbloqueada
   useEffect(() => {
      const check = () => {
         if (sessionUnlocked && !getStoredSession()) setSessionUnlocked(false);
      };
      const id = setInterval(check, 60 * 1000);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', check);
      return () => {
         clearInterval(id);
         if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', check);
      };
   }, [sessionUnlocked]);

   // ---- Menú lateral ----
   const { width } = useWindowDimensions();
   const narrow = width < 520;
   const drawerW = Math.min(310, Math.round(width * (narrow ? 0.84 : 0.34)));
   const [menuOpen, setMenuOpen] = useState(false);
   const menuAnim = useRef(new Animated.Value(0)).current;

   useEffect(() => {
      if (!menuOpen) return;
      if (reduced()) { menuAnim.setValue(1); return; }
      Animated.timing(menuAnim, {
         toValue: 1, duration: 240, easing: ease, useNativeDriver: nd,
      }).start();
   }, [menuOpen]);

   const openMenu = () => { menuAnim.setValue(0); setMenuOpen(true); };
   const closeMenu = () => {
      if (reduced()) { setMenuOpen(false); return; }
      Animated.timing(menuAnim, {
         toValue: 0, duration: 160, easing: ease, useNativeDriver: nd,
      }).start(({ finished }) => { if (finished) setMenuOpen(false); });
   };

   const goCatalog = () => {
      lockSession();
      clearSessionUnlocked();
      setSessionUnlocked(false);
      setShowStaffPortal(false);
   };

   const confirmLogout = () => {
      showConfirm('Cerrar Sesión', '¿Deseas salir del sistema y eliminar el acceso rápido por PIN?', async () => {
         await logout();
         clearSessionUnlocked();
         setSessionUnlocked(false);
         setShowStaffPortal(false);
      });
   };

   // El catálogo público no espera a Firebase Auth ni carga el panel de personal.
   if (!showStaffPortal) {
      return <PublicCatalogScreen onOpenStaffAccess={() => setShowStaffPortal(true)} />;
   }

   if (loading) return <ScreenLoader />;

   if (!user) {
      return (
         <Suspense fallback={<ScreenLoader />}>
            <LoginScreen onBackToCatalog={goCatalog} />
         </Suspense>
      );
   }

   if (!hasPin) {
      return (
         <Suspense fallback={<ScreenLoader />}>
            <View style={{ flex: 1, backgroundColor: '#0A0A0A' }}>
               <PinScreen
                  mode="SETUP"
                  onSuccess={async (pin) => { if (pin) await setupPin(pin); }}
                  onCancelLogin={() => setShowStaffPortal(false)}
               />
            </View>
         </Suspense>
      );
   }

   if (isLocked && !sessionUnlocked) {
      return (
         <Suspense fallback={<ScreenLoader />}>
            <View style={{ flex: 1, backgroundColor: '#0A0A0A' }}>
               <PinScreen
                  mode="UNLOCK"
                  onSuccess={async (pin) => {
                     if (pin) {
                        const valid = await unlockWithPin(pin);
                        if (valid) { markSessionUnlocked(); setSessionUnlocked(true); }
                        else showAlert('PIN Incorrecto', 'Verifica el código ingresado');
                     }
                  }}
                  onCancelLogin={() => {
                     clearSessionUnlocked();
                     setSessionUnlocked(false);
                     setShowStaffPortal(false);
                  }}
                  onLogout={confirmLogout}
               />
            </View>
         </Suspense>
      );
   }

   const current = NAV.find((n) => n.id === safeActiveTab);
   const showSyncButton = pendingCount > 0 || isOwner;

   return (
      <SafeAreaView style={styles.container}>
         {/* Barra Superior */}
         <View style={styles.topBar}>
            <P style={styles.iconBtn} onPress={openMenu} accessibilityLabel="Abrir menú">
               <Menu size={22} color={T.onBar} />
            </P>

            <View style={styles.staffInfoGroup}>
               <View style={styles.titleRow}>
                  <Text style={styles.staffTitle}>Panel del Personal</Text>
                  {!narrow && current && (
                     <View style={styles.sectionPill}>
                        <Text style={styles.sectionPillText}>{current.label}</Text>
                     </View>
                  )}
                  {!narrow && (
                     <View style={styles.rolePill}>
                        <Text style={styles.rolePillText}>{isOwner ? 'DUEÑO' : 'VENDEDOR'}</Text>
                     </View>
                  )}
               </View>
               <Text style={styles.staffEmail} numberOfLines={1}>{user.email}</Text>
            </View>

            <View style={styles.topActionsGroup}>
               {!narrow && (
                  <View style={isOnline ? styles.onlineChip : styles.offlineChip}>
                     {isOnline ? <Wifi size={12} color={T.onBar} /> : <WifiOff size={12} color={T.onBar} />}
                     <Text style={styles.connectionText}>{isOnline ? 'En Línea' : 'Offline'}</Text>
                  </View>
               )}

               {showSyncButton && (
                  <P style={styles.syncBtn} onPress={handleManualSync} accessibilityLabel="Sincronizar">
                     <RefreshCw size={13} color={T.onBar} />
                     {!narrow && (
                        <Text style={styles.syncBtnText}>
                           {isSyncing ? 'Sincronizando...' : pendingCount > 0 ? `${pendingCount} Pend.` : 'Sync'}
                        </Text>
                     )}
                  </P>
               )}
            </View>
         </View>

         {/* Renderizado de la Pantalla Activa */}
         <Suspense fallback={<ScreenLoader />}>
            <View style={styles.tabContent}>
               {safeActiveTab === 'inventory' && <InventoryListScreen products={products} />}
               {safeActiveTab === 'shelves' && <ShelfMapScreen products={products} />}
               {safeActiveTab === 'sales' && (
                  <SalesRegisterScreen
                     isOnline={isOnline}
                     onPendingChange={checkPendingSales}
                     products={products}
                     sellers={sellers}
                     combos={combos}
                  />
               )}
               {safeActiveTab === 'layaways' && (
                  <LayawayScreen
                     products={products}
                     sellers={sellers}
                     currentSellerName={user?.email || 'Vendedor'}
                     currentSellerId={user?.uid}
                  />
               )}
               {safeActiveTab === 'history' && <SalesHistoryScreen isOwner={isOwner} />}
               {safeActiveTab === 'sellers' && isOwner && <SellerPerformanceScreen products={products} />}
               {safeActiveTab === 'analytics' && isOwner && <AnalyticsDashboardScreen catalog={products} />}
            </View>
         </Suspense>

         {/* Menú lateral */}
         <Modal visible={menuOpen} transparent animationType="none" onRequestClose={closeMenu}>
            <View style={styles.menuRoot}>
               <Animated.View style={[styles.backdrop, { opacity: menuAnim }]}>
                  <Pressable style={StyleSheet.absoluteFill} onPress={closeMenu} accessibilityLabel="Cerrar menú" />
               </Animated.View>

               <Animated.View
                  style={[
                     styles.drawer,
                     {
                        width: drawerW,
                        transform: [{
                           translateX: menuAnim.interpolate({
                              inputRange: [0, 1], outputRange: [-drawerW, 0],
                           }),
                        }],
                     },
                  ]}
               >
                  <View style={styles.drawerHead}>
                     <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.drawerTitle}>Panel del Personal</Text>
                        <Text style={styles.staffEmail} numberOfLines={1}>{user.email}</Text>
                        <View style={styles.drawerRoleRow}>
                           <View style={[
                              styles.rolePillDrawer,
                              isOwner ? styles.rolePillOwner : styles.rolePillSeller,
                           ]}>
                              <Text style={styles.rolePillDrawerText}>
                                 {isOwner ? 'DUEÑO' : 'VENDEDOR'}
                              </Text>
                           </View>
                        </View>
                     </View>
                     <P style={styles.iconBtn} onPress={closeMenu} accessibilityLabel="Cerrar menú">
                        <X size={20} color={T.onBar} />
                     </P>
                  </View>

                  <View style={styles.drawerItems}>
                     {visibleNav.map(({ id, label, Icon }) => {
                        const active = safeActiveTab === id;
                        return (
                           <P
                              key={id}
                              style={[styles.navItem, active && styles.navItemActive]}
                              onPress={() => { setActiveTab(id); closeMenu(); }}
                           >
                              <Icon size={24} color={active ? T.ink : T.onBar} />
                              <Text style={[styles.navText, active && styles.navTextActive]}>{label}</Text>
                           </P>
                        );
                     })}
                  </View>

                  <View style={styles.drawerFooter}>
                     <P style={styles.footerBtn} onPress={() => { closeMenu(); goCatalog(); }}>
                        <Lock size={17} color={T.onBar} />
                        <Text style={styles.footerBtnText}>Ver Catálogo</Text>
                     </P>
                     <P style={styles.footerBtn} onPress={() => { closeMenu(); confirmLogout(); }}>
                        <LogOut size={17} color={T.onBar} />
                        <Text style={styles.footerBtnText}>Cerrar Sesión</Text>
                     </P>
                  </View>
               </Animated.View>
            </View>
         </Modal>
      </SafeAreaView>
   );
};

// ==========================================
// App raíz
// ==========================================
export default function App() {
   useEffect(() => {
      if (typeof navigator === 'undefined') return;
      // Limpieza: desregistra Service Workers antiguos (FCM/PWA) de visitantes previos.
      navigator.serviceWorker
         ?.getRegistrations()
         .then((registrations) => {
            registrations.forEach((registration) => {
               void registration.unregister();
            });
         })
         .catch(() => {});
   }, []);

   return (
      <GestureHandlerRootView style={{ flex: 1 }}>
         <SafeAreaProvider>
            <AuthProvider>
               <MainApp />
               <AlertHost />
            </AuthProvider>
         </SafeAreaProvider>
      </GestureHandlerRootView>
   );
}

// ==========================================
// Estilos
// ==========================================
const line = 'rgba(255,255,255,0.3)';

const styles = StyleSheet.create({
   centered: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: T.bar },
   container: { flex: 1, backgroundColor: T.bg },
   pressed: { transform: [{ scale: 0.97 }], opacity: 0.85 },

   topBar: {
      flexDirection: 'row', alignItems: 'center', gap: 12,
      paddingHorizontal: 14, paddingVertical: 12, backgroundColor: T.bar,
   },
   iconBtn: {
      width: 42, height: 42, alignItems: 'center', justifyContent: 'center',
      borderWidth: 1, borderColor: line, borderRadius: 10,
   },
   staffInfoGroup: { flex: 1, minWidth: 0 },
   titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
   staffTitle: {
      ...display, color: T.onBar, fontSize: 24, lineHeight: 24,
      fontWeight: '800', textTransform: 'uppercase',
   },
   sectionPill: {
      borderWidth: 1, borderColor: line, borderRadius: 999,
      paddingHorizontal: 10, paddingVertical: 2,
   },
   sectionPillText: { color: T.onBar, fontSize: 12, fontWeight: '700' },
   rolePill: {
      borderWidth: 1, borderColor: line, borderRadius: 999,
      paddingHorizontal: 8, paddingVertical: 2, backgroundColor: 'rgba(255,255,255,0.08)',
   },
   rolePillText: { color: T.onBar, fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
   staffEmail: { color: 'rgba(255,255,255,0.6)', fontSize: 12, marginTop: 2 },
   topActionsGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
   lockButton: {
      flexDirection: 'row', alignItems: 'center', gap: 8,
      height: 42, paddingHorizontal: 14,
      borderWidth: 1, borderColor: line, borderRadius: 10,
   },
   lockButtonText: { color: T.onBar, fontSize: 13, fontWeight: '700' },
   tabContent: { flex: 1 },

   onlineChip: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      height: 42, paddingHorizontal: 12,
      borderWidth: 1, borderColor: line, borderRadius: 10,
   },
   offlineChip: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      height: 42, paddingHorizontal: 12,
      borderWidth: 1, borderColor: 'rgba(239,68,68,0.55)', borderRadius: 10,
      backgroundColor: 'rgba(239,68,68,0.15)',
   },
   connectionText: { color: T.onBar, fontSize: 12, fontWeight: '700' },
   syncBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      height: 42, paddingHorizontal: 12,
      borderWidth: 1, borderColor: 'rgba(234,179,8,0.65)', borderRadius: 10,
      backgroundColor: 'rgba(234,179,8,0.18)',
   },
   syncBtnText: { color: T.onBar, fontSize: 12, fontWeight: '700' },

   menuRoot: { flex: 1 },
   backdrop: { ...StyleSheet.absoluteFill, backgroundColor: T.overlay },
   drawer: {
      position: 'absolute', top: 0, bottom: 0, left: 0,
      backgroundColor: '#34383D', paddingVertical: 16,
      borderTopRightRadius: 18, borderBottomRightRadius: 18,
      overflow: 'hidden',
      borderRightWidth: 1, borderRightColor: '#4B5056',
   },
   drawerHead: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      paddingHorizontal: 14, paddingBottom: 14,
      borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.14)',
   },
   drawerTitle: {
      ...display, color: '#F5F6F7', fontSize: 18, lineHeight: 22,
      fontWeight: '800', textTransform: 'uppercase',
   },
   drawerRoleRow: { flexDirection: 'row', marginTop: 4 },
   rolePillDrawer: {
      borderWidth: 1, borderRadius: 999,
      paddingHorizontal: 8, paddingVertical: 2,
   },
   rolePillOwner: { borderColor: '#FCD34D', backgroundColor: 'rgba(252,211,77,0.2)' },
   rolePillSeller: { borderColor: 'rgba(255,255,255,0.35)', backgroundColor: 'rgba(255,255,255,0.08)' },
   rolePillDrawerText: { color: '#F5F6F7', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },

   drawerItems: { flex: 1, paddingTop: 14, paddingHorizontal: 10, gap: 5 },
   navItem: {
      flexDirection: 'row', alignItems: 'center', gap: 11,
      minHeight: 48, paddingVertical: 10, paddingHorizontal: 13, borderRadius: 10,
   },
   navItemActive: { backgroundColor: '#E5E7EB', borderWidth: 1, borderColor: '#FFFFFF' },
   navText: {
      ...display, color: '#F1F3F5', fontSize: 16, lineHeight: 20,
      fontWeight: '700', textTransform: 'uppercase', flexShrink: 1,
   },
   navTextActive: { color: '#25292D' },

   drawerFooter: {
      paddingHorizontal: 10, gap: 7, paddingTop: 10,
      borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)',
   },
   footerBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 9,
      minHeight: 42, paddingVertical: 9, paddingHorizontal: 13,
      borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
      borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.04)',
   },
   footerBtnText: { color: '#F1F3F5', fontSize: 12, fontWeight: '700' },
});
