/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Order, OrderStatus, VehicleDetails, UserRole, Product, Agent, ShippingCompany, PermanentDriver, AppUser } from './types';
import { PRESET_ORDERS, PRESET_PRODUCTS, PRESET_AGENTS, PRESET_SHIPPING_COMPANIES } from './data';
import RepresentativeDashboard from './components/RepresentativeDashboard';
import ManagerDashboard from './components/ManagerDashboard';
import FactoryDashboard from './components/FactoryDashboard';
import ShippingCompanyDashboard from './components/ShippingCompanyDashboard';
import WarehouseDashboard from './components/WarehouseDashboard';
import SecurityGateDashboard from './components/SecurityGateDashboard';
import SeniorAdminDashboard from './components/SeniorAdminDashboard';
import InfrastructureInfo from './components/InfrastructureInfo';
import LoginGate from './components/LoginGate';
import TabarestanLogo from './components/TabarestanLogo';
import InstallPwaPrompt from './components/InstallPwaPrompt';
import { LockScreenOverlay, AutoLockSettingsModal } from './components/AutoLockModal';
import { 
  Smartphone, 
  ShieldAlert, 
  Truck, 
  Layers, 
  HelpCircle,
  RotateCcw,
  CheckCircle2,
  Info,
  X,
  Lock,
  User,
  Clock,
  Boxes,
  ShieldCheck
} from 'lucide-react';

export default function App() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [shippingCompanies, setShippingCompanies] = useState<ShippingCompany[]>([]);
  const [permanentDrivers, setPermanentDrivers] = useState<PermanentDriver[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<string>('نمایندگی تهران (احمدی)');
  const [activeRole, setActiveRole] = useState<UserRole | 'INFRASTRUCTURE'>('REPRESENTATIVE');
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [isIntroExpanded, setIsIntroExpanded] = useState<boolean>(false);
  const [articleConfig, setArticleConfig] = useState<{ enabled: boolean; allowed: boolean; role: string; agentCode: string | null }>({ enabled: false, allowed: false, role: '', agentCode: null });

  // Environment detection: in production, sandbox mode is strictly disabled
  const isProduction = import.meta.env.PROD || (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1');

  // Sandbox shortcut visible state: strictly default to false (fail-closed)
  const [sandboxEnabled, setSandboxEnabled] = useState<boolean>(() => {
    if (isProduction) return false;
    try {
      const saved = localStorage.getItem('tabarestan_sandbox_enabled');
      return saved !== null ? JSON.parse(saved) === true : false;
    } catch {
      return false;
    }
  });

  // Fetch initial sandbox status from server on mount (unauthenticated, fail-closed)
  useEffect(() => {
    if (isProduction) {
      setSandboxEnabled(false);
      try {
        localStorage.removeItem('tabarestan_sandbox_enabled');
      } catch {}
      return;
    }

    fetch('/api/system/sandbox-status')
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(data => {
        if (data && typeof data.sandboxEnabled === 'boolean') {
          setSandboxEnabled(data.sandboxEnabled);
          try {
            localStorage.setItem('tabarestan_sandbox_enabled', JSON.stringify(data.sandboxEnabled));
          } catch {}
        } else {
          // Fail-closed
          setSandboxEnabled(false);
        }
      })
      .catch(() => {
        // Fail-closed on any network or server error
        setSandboxEnabled(false);
      });
  }, [isProduction]);

  // Auto Lock States
  const [autoLockMinutes, setAutoLockMinutes] = useState<number>(() => {
    const saved = localStorage.getItem('tabarestan_autolock_minutes');
    return saved !== null ? Number(saved) : 15;
  });
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [isAutoLockSettingsOpen, setIsAutoLockSettingsOpen] = useState<boolean>(false);

  // Auto-Lock Inactivity Listener
  const lastActivityRef = React.useRef<number>(Date.now());

  useEffect(() => {
    if (!currentUser || autoLockMinutes <= 0) return;

    const resetTimer = () => {
      lastActivityRef.current = Date.now();
    };

    const events = ['mousemove', 'keydown', 'pointerdown', 'touchstart', 'scroll', 'click'];
    events.forEach(evt => window.addEventListener(evt, resetTimer, { passive: true }));

    const interval = setInterval(() => {
      if (!isLocked && currentUser && autoLockMinutes > 0) {
        const inactiveMs = Date.now() - lastActivityRef.current;
        if (inactiveMs >= autoLockMinutes * 60 * 1000) {
          setIsLocked(true);
        }
      }
    }, 5000);

    return () => {
      events.forEach(evt => window.removeEventListener(evt, resetTimer));
      clearInterval(interval);
    };
  }, [currentUser, autoLockMinutes, isLocked]);

  // Periodic heartbeat to track online status on server
  useEffect(() => {
    if (!currentUser) return;
    const sendHeartbeat = async () => {
      try {
        await fetch('/api/users/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUser.id,
            username: currentUser.username,
            fullName: currentUser.fullName,
            role: currentUser.role,
            agentCode: currentUser.agentCode
          })
        });
      } catch (err) {
        // ignore network error
      }
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 30000);
    return () => clearInterval(interval);
  }, [currentUser]);

  const handleSaveAutoLockMinutes = (minutes: number) => {
    setAutoLockMinutes(minutes);
    localStorage.setItem('tabarestan_autolock_minutes', minutes.toString());
    if (minutes === 0) {
      showToast('🔴 قفل خودکار عدم فعالیت غیرفعال شد.', 'info');
    } else {
      showToast(`⏱️ قفل خودکار عدم فعالیت روی ${minutes} دقیقه تنظیم شد.`, 'success');
    }
  };

  const handleToggleSandbox = () => {
    if (isProduction) {
      showToast('⚠️ امکان فعال‌سازی حالت شبیه‌ساز (Sandbox) در محیط عملیاتی وجود ندارد.', 'error');
      return;
    }
    setSandboxEnabled(prev => {
      const next = !prev;
      localStorage.setItem('tabarestan_sandbox_enabled', JSON.stringify(next));
      fetch('/api/system/sandbox-status', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ sandboxEnabled: next })
      }).catch(err => console.error("Error saving sandbox status:", err));
      showToast(next ? '🟢 میانبرهای شبیه‌ساز ورود به عنوان تست (Sandbox) فعال شدند.' : '🔴 میانبرهای شبیه‌ساز ورود به عنوان تست (Sandbox) غیرفعال و پنهان شدند.', 'info');
      return next;
    });
  };

  // Change Password Modal States
  const [isChangePasswordModalOpen, setIsChangePasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isPasswordSubmitting, setIsPasswordSubmitting] = useState(false);

  const normalizePersianDigits = (str: string): string => {
    if (!str) return '';
    return str
      .replace(/[۰-۹]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 1776 + 48))
      .replace(/[٠-٩]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 1632 + 48));
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);

    const cleanCurrent = normalizePersianDigits(currentPassword.trim());
    const cleanNew = normalizePersianDigits(newPassword.trim());
    const cleanConfirm = normalizePersianDigits(confirmPassword.trim());

    if (!cleanCurrent || !cleanNew || !cleanConfirm) {
      const err = 'لطفاً تمامی فیلدها را تکمیل فرمایید.';
      setPasswordError(err);
      showToast(err, 'error');
      return;
    }
    if (cleanNew !== cleanConfirm) {
      const err = 'رمز عبور جدید و تکرار آن با یکدیگر مطابقت ندارند.';
      setPasswordError(err);
      showToast(err, 'error');
      return;
    }
    if (cleanNew.length < 6) {
      const err = 'کلمه عبور جدید باید حداقل ۶ کاراکتر باشد.';
      setPasswordError(err);
      showToast(err, 'error');
      return;
    }
    if (cleanNew === '123456') {
      const err = 'استفاده از کلمه عبور پیش‌فرض (۱۲۳۴۵۶) مجاز نیست. لطفاً یک رمز عبور جدید و اختصاصی وارد کنید.';
      setPasswordError(err);
      showToast(err, 'error');
      return;
    }
    if (!currentUser) return;

    setIsPasswordSubmitting(true);
    try {
      const token = localStorage.getItem('tabarestan_token');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const res = await fetch(`/api/users/${currentUser.id}/change-password`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ currentPassword: cleanCurrent, newPassword: cleanNew })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.token) {
          localStorage.setItem('tabarestan_token', data.token);
        }
        showToast('🔒 کلمه عبور شما با موفقیت تغییر یافت.', 'success');
        setPasswordError(null);
        setIsChangePasswordModalOpen(false);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        const updatedUser = { ...currentUser, mustChangePassword: false };
        setCurrentUser(updatedUser);
        localStorage.setItem('tabarestan_user', JSON.stringify(updatedUser));
        await refreshAllData(true);
      } else {
        const errorMsg = await getErrorMessage(res, 'خطا در تغییر کلمه عبور.');
        setPasswordError(errorMsg);
        showToast(errorMsg, 'error');
      }
    } catch (err: any) {
      console.error(err);
      const networkErr = 'ارتباط با سرور برقرار نشد. لطفاً مجدداً تلاش فرمایید.';
      setPasswordError(networkErr);
      showToast(networkErr, 'error');
    } finally {
      setIsPasswordSubmitting(false);
    }
  };

  // Edit Profile (Phone & Address) Modal States
  const [isEditProfileModalOpen, setIsEditProfileModalOpen] = useState(false);
  const [profileTargetCategory, setProfileTargetCategory] = useState<'USER' | 'AGENT' | 'SHIPPING'>('USER');
  const [selectedAgentForProfile, setSelectedAgentForProfile] = useState<string>('');
  const [selectedShippingForProfile, setSelectedShippingForProfile] = useState<string>('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileAddress, setProfileAddress] = useState('');
  const [isProfileSubmitting, setIsProfileSubmitting] = useState(false);

  const handleOpenEditProfile = (targetAgentId?: string | any, targetShippingId?: string) => {
    const cleanAgentId = typeof targetAgentId === 'string' ? targetAgentId : undefined;
    const cleanShippingId = typeof targetShippingId === 'string' ? targetShippingId : undefined;

    if (cleanAgentId) {
      const ag = agents.find(a => a.id === cleanAgentId || a.agentCode === cleanAgentId || a.alias === cleanAgentId);
      if (ag) {
        setProfileTargetCategory('AGENT');
        setSelectedAgentForProfile(ag.id);
        setProfilePhone(ag.phoneNumber || '');
        setProfileAddress(ag.address || '');
        setIsEditProfileModalOpen(true);
        return;
      }
    }

    if (cleanShippingId) {
      const sc = shippingCompanies.find(s => s.id === cleanShippingId || s.code === cleanShippingId);
      if (sc) {
        setProfileTargetCategory('SHIPPING');
        setSelectedShippingForProfile(sc.id);
        setProfilePhone(sc.phoneNumber || '');
        setProfileAddress(sc.address || '');
        setIsEditProfileModalOpen(true);
        return;
      }
    }

    if (activeRole === 'REPRESENTATIVE' && selectedAgent) {
      const ag = agents.find(a => a.alias === selectedAgent || a.agentCode === selectedAgent || a.id === selectedAgent);
      if (ag) {
        setProfileTargetCategory('AGENT');
        setSelectedAgentForProfile(ag.id);
        setProfilePhone(ag.phoneNumber || '');
        setProfileAddress(ag.address || '');
        setIsEditProfileModalOpen(true);
        return;
      }
    }

    if (activeRole === 'SHIPPING_COMPANY') {
      let targetSc = shippingCompanies[0];
      if (currentUser?.shippingCompanyId) {
        const sc = shippingCompanies.find(s => s.id === currentUser.shippingCompanyId);
        if (sc) targetSc = sc;
      }
      if (targetSc) {
        setProfileTargetCategory('SHIPPING');
        setSelectedShippingForProfile(targetSc.id);
        setProfilePhone(targetSc.phoneNumber || '');
        setProfileAddress(targetSc.address || '');
        setIsEditProfileModalOpen(true);
        return;
      }
    }

    if (currentUser) {
      setProfileTargetCategory('USER');
      setProfilePhone(currentUser.phoneNumber || '');
      
      if (currentUser.role === 'REPRESENTATIVE' && currentUser.agentCode) {
        const ag = agents.find(a => a.agentCode === currentUser.agentCode);
        setProfileAddress(ag?.address || '');
      } else if (currentUser.role === 'SHIPPING_COMPANY' && currentUser.shippingCompanyId) {
        const sc = shippingCompanies.find(s => s.id === currentUser.shippingCompanyId);
        setProfileAddress(sc?.address || '');
      } else {
        setProfileAddress('');
      }
    } else {
      if (agents.length > 0) {
        setProfileTargetCategory('AGENT');
        setSelectedAgentForProfile(agents[0].id);
        setProfilePhone(agents[0].phoneNumber || '');
        setProfileAddress(agents[0].address || '');
      } else if (shippingCompanies.length > 0) {
        setProfileTargetCategory('SHIPPING');
        setSelectedShippingForProfile(shippingCompanies[0].id);
        setProfilePhone(shippingCompanies[0].phoneNumber || '');
        setProfileAddress(shippingCompanies[0].address || '');
      } else {
        setProfileTargetCategory('USER');
        setProfilePhone('');
        setProfileAddress('');
      }
    }
    setIsEditProfileModalOpen(true);
  };

  const handleUpdateProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profilePhone.trim()) {
      showToast('لطفا شماره همراه را وارد کنید.', 'error');
      return;
    }

    setIsProfileSubmitting(true);
    try {
      if (profileTargetCategory === 'USER' && currentUser) {
        const res = await fetch(`/api/users/${currentUser.id}/profile`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phoneNumber: profilePhone,
            address: profileAddress
          })
        });

        if (res.ok) {
          const data = await res.json();
          showToast('👤 مشخصات شماره همراه و آدرس با موفقیت به‌روزرسانی شد.', 'success');
          setIsEditProfileModalOpen(false);
          if (data.user) {
            const updatedUser = { ...currentUser, phoneNumber: data.user.phoneNumber };
            setCurrentUser(updatedUser);
            localStorage.setItem('tabarestan_user', JSON.stringify(updatedUser));
          }
          refreshAllData();
        } else {
          const errText = await getErrorMessage(res, 'خطا در به‌روزرسانی مشخصات.');
          showToast(errText, 'error');
        }
      } else if (profileTargetCategory === 'AGENT') {
        const ag = agents.find(a => a.id === selectedAgentForProfile);
        if (!ag) {
          showToast('نمایندگی انتخاب‌شده یافت نشد.', 'error');
          return;
        }
        const updatedAgentData = {
          ...ag,
          phoneNumber: profilePhone,
          address: profileAddress
        };
        const success = await handleUpdateAgent(updatedAgentData);
        if (success) {
          showToast(`📍 آدرس و شماره همراه نمایندگی "${ag.alias || ag.fullName}" با موفقیت به‌روزرسانی شد.`, 'success');
          setIsEditProfileModalOpen(false);
          refreshAllData();
        }
      } else if (profileTargetCategory === 'SHIPPING') {
        const sc = shippingCompanies.find(s => s.id === selectedShippingForProfile);
        if (!sc) {
          showToast('شرکت باربری انتخاب‌شده یافت نشد.', 'error');
          return;
        }
        const updatedCompanyData = {
          ...sc,
          phoneNumber: profilePhone,
          address: profileAddress
        };
        const success = await handleUpdateShippingCompany(updatedCompanyData);
        if (success) {
          showToast(`📍 آدرس و شماره همراه شرکت باربری "${sc.name}" با موفقیت به‌روزرسانی شد.`, 'success');
          setIsEditProfileModalOpen(false);
          refreshAllData();
        }
      }
    } catch (err: any) {
      showToast(err.message || 'خطا در ارتباط با سرور.', 'error');
    } finally {
      setIsProfileSubmitting(false);
    }
  };

  // Load user session from localStorage
  useEffect(() => {
    const savedUser = localStorage.getItem('tabarestan_user');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        setCurrentUser(parsed);
        setActiveRole(parsed.role);
        if (parsed.mustChangePassword) {
          setIsChangePasswordModalOpen(true);
        }
      } catch (e) {
        console.error('Failed parsing tabarestan_user:', e);
      }
    }
  }, []);

  // Read-only Article statement feature gate (server-side toggle + role scope)
  useEffect(() => {
    if (!currentUser) {
      setArticleConfig({ enabled: false, allowed: false, role: '', agentCode: null });
      return;
    }
    let cancelled = false;
    const refreshArticleConfig = () => {
      fetch('/api/article/config', { headers: { Authorization: `Bearer ${localStorage.getItem('tabarestan_token') || ''}` } })
        .then(res => res.ok ? res.json() : null)
        .then(cfg => {
          if (cancelled || !cfg) return;
          setArticleConfig(cfg);
        })
        .catch(() => {});
    };
    refreshArticleConfig();
    window.addEventListener('focus', refreshArticleConfig);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refreshArticleConfig);
    };
  }, [currentUser?.id, currentUser?.role, currentUser?.agentCode]);

  // Track initialized user session agent to prevent polling resets
  const initializedUserAgentRef = React.useRef<string | null>(null);

  // Securely enforce roles and agent selection based on logged in user details ONCE per user session
  useEffect(() => {
    if (currentUser) {
      if (currentUser.role !== 'SALES_MANAGER' && currentUser.role !== 'SYSTEM_ADMIN') {
        setActiveRole(currentUser.role);
      }
      if (currentUser.role === 'REPRESENTATIVE' && currentUser.agentCode) {
        const userKey = `${currentUser.id}_${currentUser.agentCode}`;
        if (initializedUserAgentRef.current !== userKey) {
          const allAgents = agents.length > 0 ? agents : PRESET_AGENTS;
          const ag = allAgents.find(a => a.agentCode === currentUser.agentCode);
          if (ag) {
            setSelectedAgent(ag.alias);
            initializedUserAgentRef.current = userKey;
          }
        }
      }
    } else {
      initializedUserAgentRef.current = null;
    }
  }, [currentUser, agents]);

  // Custom Toast Notification State
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ message, type });
  };

  // Auto-hide toast after 4 seconds
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => {
        setToast(null);
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  // Custom Confirm Modal State
  const [confirmConfig, setConfirmConfig] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  const askConfirm = (title: string, message: string, onConfirm: () => void) => {
    setConfirmConfig({ title, message, onConfirm });
  };

  // Robust helper to safely parse JSON from a response, handling non-JSON content gracefully
  const safeParseResponse = async (res: Response, fallbackValue: any = []) => {
    try {
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        console.warn(`[API] Expected JSON for ${res.url} but received Content-Type: ${contentType}`);
        try {
          const bodyText = await res.text();
          console.warn("[API] Response preview:", bodyText.substring(0, 150));
        } catch {}
        return fallbackValue;
      }
      return await res.json();
    } catch (err: any) {
      console.error(`[API] Error custom-parsing JSON for ${res.url}:`, err);
      return fallbackValue;
    }
  };

  // Helper to extract error message from response, handling HTML/text error pages elegantly
  const getErrorMessage = async (res: Response, defaultMessage: string = "خطای ناشناخته در سرور"): Promise<string> => {
    try {
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await res.json();
        return data.error || data.message || defaultMessage;
      } else {
        const text = await res.text();
        // Remove HTML tags to extract raw description if any (e.g. Express 500 Stack trace/Status Error)
        const cleanText = text.replace(/<[^>]*>/g, '').trim();
        // Extract the first non-empty lines with a length cap
        const trimmedMessage = cleanText.split('\n').map(l => l.trim()).filter(l => l.length > 0).join(' | ').substring(0, 160);
        return trimmedMessage || `پاسخ وب‌سرور (${res.status} ${res.statusText})`;
      }
    } catch (err: any) {
      return `${defaultMessage} (${err.message || "خطای پردازش"})`;
    }
  };

  // Helper to attach stored JWT token to API requests for robust authentication
  const getAuthHeaders = (extraHeaders: Record<string, string> = {}): Record<string, string> => {
    const token = localStorage.getItem('tabarestan_token');
    const headers: Record<string, string> = { ...extraHeaders };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  };

  // Conditional bootstrap revalidation: avoid re-sending the ~530KB base64 media payload every 10s
  const bootstrapEtagRef = React.useRef<string | null>(null);
  const bootstrapInFlightRef = React.useRef<Promise<boolean> | null>(null);

  // Load data from production Express API with high-speed unified bootstrap & fallback
  const refreshAllData = async (bypassCache: boolean = true) => {
    // Only query protected data if a user session exists
    const token = localStorage.getItem('tabarestan_token');
    if (!currentUser && !token) {
      return;
    }
    // Coalesce duplicate triggers (login effect + explicit refresh, overlapping polls)
    if (bootstrapInFlightRef.current) {
      await bootstrapInFlightRef.current;
      return;
    }

    const sync = (async (): Promise<boolean> => {
      try {
        const headers = getAuthHeaders();
        if (bootstrapEtagRef.current) {
          headers['If-None-Match'] = bootstrapEtagRef.current;
        }
        const res = await fetch('/api/sync/bootstrap', { headers });
        if (res.status === 304) return true;
        if (res.status === 401) bootstrapEtagRef.current = null;
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.products)) {
            bootstrapEtagRef.current = res.headers.get('ETag') || null;
            setProducts(data.products);
            setAgents(data.agents || []);
            setShippingCompanies(data.shippingCompanies || []);
            setPermanentDrivers(data.permanentDrivers || []);
            setOrders(data.orders || []);
            if (typeof data.sandboxEnabled === 'boolean') {
              setSandboxEnabled(isProduction ? false : data.sandboxEnabled);
            }
            return true;
          }
        }
      } catch (bootstrapErr) {
        console.warn("[API] Bootstrap endpoint unavailable, falling back to individual calls:", bootstrapErr);
      }
      return false;
    })();
    bootstrapInFlightRef.current = sync;
    let bootstrapOk = false;
    try {
      bootstrapOk = await sync;
    } finally {
      bootstrapInFlightRef.current = null;
    }
    if (bootstrapOk) return;

    const fetchWithFallback = async (url: string, setter: (data: any) => void) => {
      try {
        const fetchUrl = bypassCache ? `${url}?_t=${Date.now()}` : url;
        const res = await fetch(fetchUrl, { headers: getAuthHeaders() });
        if (res.ok) {
          const parsed = await safeParseResponse(res, []);
          setter(parsed);
        } else if (res.status !== 401) {
          console.warn(`[API] Fetch failed for ${url} with status: ${res.status}`);
        }
      } catch (err) {
        console.error(`[API] Network error fetching ${url}:`, err);
      }
    };

    await Promise.all([
      fetchWithFallback('/api/products', setProducts),
      fetchWithFallback('/api/agents', setAgents),
      fetchWithFallback('/api/shipping-companies', setShippingCompanies),
      fetchWithFallback('/api/permanent-drivers', setPermanentDrivers),
      fetchWithFallback('/api/orders', setOrders)
    ]);
  };

  useEffect(() => {
    // Only synchronize dashboard data when a user is actively logged in
    if (!currentUser) return;
    refreshAllData();
    const interval = setInterval(() => refreshAllData(false), 10000);
    return () => clearInterval(interval);
  }, [currentUser]);

  // Permanent Drivers Management Handlers
  const handleAddPermanentDriver = async (driverData: Partial<PermanentDriver>): Promise<boolean> => {
    try {
      const response = await fetch('/api/permanent-drivers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(driverData)
      });
      if (response.ok) {
        showToast(`🚗 مشخصات راننده «${driverData.driverName}» با موفقیت ثبت گردید.`, 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت راننده');
        showToast(`خطا در ثبت راننده: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  const handleBulkImportPermanentDrivers = async (driversArray: Partial<PermanentDriver>[]): Promise<boolean> => {
    try {
      const response = await fetch('/api/permanent-drivers/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ drivers: driversArray })
      });
      if (response.ok) {
        const data = await response.json();
        showToast(`📂 تعداد ${data.count || driversArray.length} راننده با موفقیت از اکسل ایمپورت و ثبت گردیدند.`, 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ایمپورت گروهی رانندگان');
        showToast(`خطا در ایمپورت رانندگان: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  const handleUpdatePermanentDriver = async (driverData: PermanentDriver): Promise<boolean> => {
    try {
      const response = await fetch(`/api/permanent-drivers/${driverData.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(driverData)
      });
      if (response.ok) {
        showToast(`✏️ مشخصات راننده «${driverData.driverName}» با موفقیت به‌روزرسانی شد.`, 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ویرایش راننده');
        showToast(`خطا در ویرایش راننده: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  const handleTogglePermanentDriver = async (driverId: string) => {
    try {
      const response = await fetch(`/api/permanent-drivers/${driverId}/toggle`, {
        method: 'PATCH'
      });
      if (response.ok) {
        showToast('وضعیت راننده با موفقیت تغییر کرد.', 'info');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در تغییر وضعیت راننده');
        showToast(errorMsg, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  const handleDeletePermanentDriver = async (driverId: string) => {
    try {
      const response = await fetch(`/api/permanent-drivers/${driverId}`, {
        method: 'DELETE'
      });
      if (response.ok) {
        showToast('اطلاعات راننده از سیستم حذف گردید.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در حذف راننده');
        showToast(errorMsg, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // Restored user data and the displayed dashboard alone do not grant order creation.
  const [verifiedOrderUser, setVerifiedOrderUser] = useState<AppUser | null>(null);
  const creatingOrder = React.useRef(false);
  const matchesOrderSession = async (expected: AppUser, headers: Record<string, string>) => {
    const response = await fetch('/api/auth/me', { headers, cache: 'no-store' });
    if (!response.ok) return false;
    const session = await response.json();
    const user = session?.user;
    return session?.success === true && user?.id === expected.id && user.role === expected.role &&
      user.isEnabled === true && !user.mustChangePassword &&
      (user.role === 'SALES_MANAGER' || (user.role === 'REPRESENTATIVE' && !!user.agentCode &&
        user.agentCode === expected.agentCode));
  };
  useEffect(() => {
    if (!currentUser?.id || currentUser.mustChangePassword ||
        (currentUser.role !== 'SALES_MANAGER' && currentUser.role !== 'REPRESENTATIVE')) return;
    let cancelled = false;
    const verifyOrderUser = async () => {
      try {
        const verified = await matchesOrderSession(currentUser, getAuthHeaders());
        if (!cancelled && verified) setVerifiedOrderUser(currentUser);
      } catch {
        if (!cancelled) showToast('امکان بررسی مجوز ثبت سفارش وجود ندارد.', 'error');
      }
    };
    void verifyOrderUser();
    return () => { cancelled = true; };
  }, [currentUser]);

  const canCreateOrder = !!currentUser && verifiedOrderUser === currentUser &&
    currentUser.role === activeRole && (activeRole === 'SALES_MANAGER' || activeRole === 'REPRESENTATIVE');

  const handleCreateOrder = async (orderData: Partial<Order>): Promise<string | null> => {
    if (creatingOrder.current) return null;
    const code = orderData.agentCode;
    const unassigned = currentUser?.role === 'SALES_MANAGER' && code === 'AG-0000';
    const agent = !unassigned && agents.find(a => a.isEnabled && a.agentCode === code);
    if (!currentUser || !canCreateOrder || isLocked || !code?.trim() || code !== code.trim() ||
        (!unassigned && (code === 'AG-0000' || !agent)) ||
        (currentUser.role === 'REPRESENTATIVE' && code !== currentUser.agentCode)) {
      showToast('مجوز ثبت سفارش با این کد نمایندگی وجود ندارد.', 'error');
      return null;
    }
    creatingOrder.current = true;
    try {
      // A different session may have replaced the stored login since the wizard opened.
      const headers = getAuthHeaders({ 'Content-Type': 'application/json' });
      if (!await matchesOrderSession(currentUser, headers) || headers.Authorization !== getAuthHeaders().Authorization) {
        showToast('هویت کاربر تأیید نشد. سفارش ارسال نشد.', 'error');
        return null;
      }
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          customerName: unassigned ? orderData.buyerName : orderData.customerName,
          agentCode: code,
          productId: orderData.productId,
          productName: orderData.productName,
          quantity: orderData.quantity,
          unit: orderData.unit,
          destinationCity: orderData.destinationCity,
          exactAddress: orderData.exactAddress || '',
          phoneNumber: orderData.phoneNumber || '',
          buyerName: orderData.buyerName || orderData.customerName || '',
          notes: orderData.notes || '',
          itemsJson: orderData.itemsJson || null,
          paymentTrackingCode: orderData.paymentTrackingCode || null,
          paymentReceiptUrl: orderData.paymentReceiptUrl || null,
          paymentReceiptName: orderData.paymentReceiptName || null,
          isExportOrder: orderData.isExportOrder || false,
          destinationCountry: orderData.destinationCountry || null,
          deliveryLocationUrl: orderData.deliveryLocationUrl || null
        })
      });

      if (response.status !== 201) {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت سفارش در سرور');
        showToast(`خطا در ثبت سفارش: ${errorMsg}`, 'error');
        return null;
      }
      const created = await response.json();
      if (created?.success !== true || typeof created.id !== 'string' || !created.id.trim()) {
        showToast('شناسه سفارش دریافت نشد. پیش از ارسال مجدد، فهرست سفارش‌ها را بررسی کنید.', 'error');
        return null;
      }
      showToast(`سفارش با شناسه ${created.id} ثبت شد.`, 'success');
      void refreshAllData();
      return created.id;
    } catch {
      showToast('نتیجه ثبت سفارش مشخص نیست. پیش از ارسال مجدد، فهرست سفارش‌ها را بررسی کنید.', 'error');
      return null;
    } finally {
      creatingOrder.current = false;
    }
  };

  // 1a. Cancel Order (Called by Representative)
  const handleCancelOrder = async (orderId: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/cancel`, {
        method: 'PATCH',
      });
      if (response.ok) {
        showToast('سفارش شما با موفقیت لغو شد.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در لغو سفارش');
        showToast(`خطا در لغو سفارش: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 1b. Update Order Delivery Location (GPS/Map URL)
  const handleUpdateOrderLocation = async (orderId: string, deliveryLocationUrl: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/location`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryLocationUrl })
      });
      if (response.ok) {
        showToast('موقعیت مکانی تحویل بار با موفقیت بروزرسانی شد.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت موقعیت مکانی');
        showToast(`خطا: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ثبت موقعیت مکانی', 'error');
    }
  };

  // 1b. Update Payment Tracking Code (Called by Representative)
  const handleUpdatePaymentTracking = async (orderId: string, paymentTrackingCode: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/payment-tracking`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentTrackingCode })
      });
      if (response.ok) {
        showToast('کد رهگیری پرداخت با موفقیت ثبت شد.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت کد رهگیری پرداخت');
        showToast(`خطا در ثبت کد رهگیری: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 1b2. Update Payment Receipt File & Tracking Code (Called by Representative)
  const handleUpdatePaymentReceipt = async (orderId: string, receiptData: { paymentReceiptUrl?: string; paymentReceiptName?: string; paymentTrackingCode?: string }) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/payment-receipt`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(receiptData)
      });
      if (response.ok) {
        showToast('تصویر فیش واریزی و کد رهگیری با موفقیت بروزرسانی شد.', 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت فیش واریزی');
        showToast(`خطا: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  // 1c. Edit Order Request (Called by Representative at any stage)
  const handleEditOrder = async (orderId: string, editData: Partial<Order>) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/edit`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editData)
      });
      if (response.ok) {
        showToast('اصلاحیه سفارش با موفقیت ارسال شد و جهت تایید در کارتابل مدیر بازرگانی قرار گرفت. نوبت سفارش محفوظ است.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت ویرایش سفارش');
        showToast(`خطا: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ثبت ویرایش سفارش', 'error');
    }
  };

  // 1d. Approve Order Edit (Called by Sales Manager)
  const handleApproveOrderEdit = async (orderId: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/approve-edit`, {
        method: 'PATCH'
      });
      if (response.ok) {
        showToast('تغییرات و اصلاحیه سفارش با موفقیت تایید و اعمال شد. نوبت سفارش ثابت ماند.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در تایید ویرایش سفارش');
        showToast(`خطا: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در تایید ویرایش سفارش', 'error');
    }
  };

  // 1e. Reject Order Edit (Called by Sales Manager)
  const handleRejectOrderEdit = async (orderId: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/reject-edit`, {
        method: 'PATCH'
      });
      if (response.ok) {
        showToast('درخواست ویرایش سفارش رد شد و اطلاعات قبلی فاکتور حفظ گردید.', 'info');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در رد ویرایش سفارش');
        showToast(`خطا: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در رد ویرایش سفارش', 'error');
    }
  };

  // 1f. Apply Order-Specific Discount (Called by Sales Manager)
  const handleApplyOrderDiscount = async (
    orderId: string,
    payload: { reason: string; items: Array<{ discountType: 'NONE' | 'PERCENT' | 'AMOUNT' | 'FINAL'; discountValue?: number }> }
  ): Promise<boolean> => {
    try {
      const response = await fetch(`/api/orders/${orderId}/discount`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (response.ok) {
        showToast('تخفیف موردی سفارش با موفقیت اعمال و در سابقه ثبت شد.', 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در اعمال تخفیف موردی');
        showToast(`خطا: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در اعمال تخفیف موردی', 'error');
      return false;
    }
  };

  // 2. Approve Order (Called by Sales Manager)
  const handleApproveOrder = async (orderId: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/approve`, {
        method: 'PATCH'
      });

      if (response.ok) {
        showToast('سفارش مورد تایید قرار گرفت و به صف ارسال باربری کارخانه اضافه شد.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در تایید سفارش در سرور');
        showToast(`خطا در تایید سفارش: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 3. Reject Order (Called by Sales Manager)
  const handleRejectOrder = async (orderId: string, reason: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/reject`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });

      if (response.ok) {
        showToast('سفارش لغو شد و تاریخچه با علت لغو به‌روزرسانی گردید.', 'info');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در رد سفارش در سرور');
        showToast(`خطا در لغو سفارش: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 3a. Dispatch to Factory (Called by Sales Manager)
  const handleDispatchToFactory = async (orderId: string, comment?: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/dispatch-factory`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comment })
      });

      if (response.ok) {
        showToast('سفارش جهت تأمین وسیله نقلیه به کارخانه ارجاع شد.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت ارسال به کارخانه');
        showToast(`خطا در ارجاع به کارخانه: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 3b. Re-arrange priorities of approved orders (Called by Sales Manager)
  const handleUpdateAllOrders = async (updatedOrders: Order[]) => {
    try {
      const sorted = updatedOrders.map((o, idx) => {
        const hasShippingCompany = Boolean(o.shippingCompanyId && String(o.shippingCompanyId).trim());
        const canEditPriority =
          o.status === 'APPROVED_BY_SALES' ||
          (o.status === 'SENT_TO_FACTORY' && !hasShippingCompany);
        const existingPriority = Number(o.priorityIndex ?? 0);
        return {
          id: o.id,
          priorityIndex: canEditPriority
            ? idx
            : (Number.isSafeInteger(existingPriority) && existingPriority >= 0 ? existingPriority : 0)
        };
      });

      const response = await fetch('/api/orders/reorder-priorities', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sortedOrders: sorted })
      });

      if (response.ok) {
        setOrders(updatedOrders);
        showToast('اولویت‌بندی سفارشات با موفقیت به‌روزرسانی شد.', 'success');
      } else {
        showToast('خطا در ذخیره‌سازی اولویت‌بندی در سرور', 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 3c. Product Management (Called by Sales Manager)
  const handleCreateProduct = async (newProduct: Product): Promise<boolean> => {
    try {
      const response = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProduct)
      });

      if (response.ok) {
        showToast(`محصول جدید با موفقیت به سبد تولیدی کارخانه اضافه شد.`, 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت محصول در سرور');
        showToast(`خطا در ثبت محصول: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  const handleToggleProductStatus = async (productId: string) => {
    try {
      const response = await fetch(`/api/products/${productId}/toggle`, {
        method: 'PATCH'
      });

      if (response.ok) {
        refreshAllData();
      } else {
        showToast('خطا در تغییر وضعیت محصول در سرور', 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    try {
      const response = await fetch(`/api/products/${productId}`, {
        method: 'DELETE'
      });

      if (response.ok) {
        showToast('محصول از لیست کارخانه حذف گردید.', 'info');
        refreshAllData();
      } else {
        showToast('خطا در حذف محصول در سرور', 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  const handleUpdateProduct = async (productData: Product): Promise<boolean> => {
    try {
      const response = await fetch(`/api/products/${productData.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(productData)
      });
      if (response.ok) {
        showToast('اطلاعات محصول با موفقیت به‌روزرسانی شد.', 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت تغییرات محصول');
        showToast(`خطا در ثبت تغییرات محصول: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  // 3d. Agent Management (Called by Sales Manager)
  const handleCreateAgent = async (newAgent: Agent): Promise<boolean> => {
    try {
      const response = await fetch('/api/agents', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(newAgent)
      });

      if (response.ok) {
        showToast(`نمایندگی رسمی جدید (${newAgent.alias}) با موفقیت عضو شبکه شد.`, 'success');
        await refreshAllData(true);
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت نمایندگی در سرور');
        showToast(`خطا در ثبت نمایندگی: ${errorMsg}`, 'error');
        await refreshAllData(true);
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  const handleToggleAgentStatus = async (agentId: string) => {
    try {
      const response = await fetch(`/api/agents/${agentId}/toggle`, {
        method: 'PATCH',
        headers: getAuthHeaders()
      });

      if (response.ok) {
        await refreshAllData(true);
      } else {
        showToast('خطا در تغییر وضعیت نمایندگی در سرور', 'error');
        await refreshAllData(true);
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  const handleDeleteAgent = async (agentId: string) => {
    try {
      const response = await fetch(`/api/agents/${agentId}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });

      if (response.ok) {
        showToast('نمایندگی از سیستم با موفقیت حذف گردید.', 'info');
        await refreshAllData(true);
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در حذف نمایندگی در سرور');
        showToast(`خطا در حذف نمایندگی: ${errorMsg}`, 'error');
        await refreshAllData(true);
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  const handleUpdateAgent = async (agentData: Agent): Promise<boolean> => {
    try {
      const response = await fetch(`/api/agents/${agentData.id}`, {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(agentData)
      });
      if (response.ok) {
        showToast('اطلاعات نمایندگی با موفقیت به‌روزرسانی شد.', 'success');
        await refreshAllData(true);
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت تغییرات نمایندگی');
        showToast(`خطا در ثبت تغییرات نمایندگی: ${errorMsg}`, 'error');
        await refreshAllData(true);
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  // 3f. Shipping Companies Management (Called by Sales Manager)
  const handleCreateShippingCompany = async (newCompany: ShippingCompany): Promise<boolean> => {
    try {
      const response = await fetch('/api/shipping-companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newCompany)
      });

      if (response.ok) {
        showToast(`باربری جدید (${newCompany.name}) با موفقیت به پرتال افزوده شد.`, 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت باربری در سرور');
        showToast(`خطا در ثبت باربری: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  const handleUpdateShippingCompany = async (updatedCompany: ShippingCompany): Promise<boolean> => {
    try {
      const response = await fetch(`/api/shipping-companies/${updatedCompany.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedCompany)
      });

      if (response.ok) {
        showToast(`اطلاعات شرکت حمل و نقل (${updatedCompany.name}) با موفقیت بروزرسانی شد.`, 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ویرایش شرکت حمل و نقل');
        showToast(`خطا در ویرایش باربری: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  const handleToggleShippingCompanyStatus = async (companyId: string) => {
    try {
      const response = await fetch(`/api/shipping-companies/${companyId}/toggle`, {
        method: 'PATCH'
      });

      if (response.ok) {
        refreshAllData();
      } else {
        showToast('خطا در تغییر وضعیت باربری در سرور', 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  const handleDeleteShippingCompany = async (companyId: string) => {
    try {
      const response = await fetch(`/api/shipping-companies/${companyId}`, {
        method: 'DELETE'
      });

      if (response.ok) {
        showToast('باربری ترابری از سیستم حذف گردید.', 'info');
        refreshAllData();
      } else {
        showToast('خطا در حذف باربری در سرور', 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 3e. Bulk / Batch action handlers (Called by Sales Manager)
  const handleApproveAllOrders = async (orderIds?: string[]) => {
    try {
      const response = await fetch('/api/orders/bulk-approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderIds })
      });

      if (response.ok) {
        showToast(
          orderIds && orderIds.length > 0
            ? `${orderIds.length} سفارش انتخاب‌شده با موفقیت تایید شدند.`
            : 'تمامی سفارشات معلق با موفقیت تایید سیستم شدند.',
          'success'
        );
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در تایید دسته‌جمعی سفارشات');
        showToast(errorMsg, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  const handleDispatchAllToFactory = async () => {
    try {
      const response = await fetch('/api/orders/bulk-dispatch', {
        method: 'POST'
      });

      if (response.ok) {
        showToast('تمامی سفارشات تایید شده به واحد فروش کارخانه ارسال شدند.', 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ارجاع دسته‌جمعی به کارخانه');
        showToast(errorMsg, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 4. Assign Logistics Truck (Called by Factory Transport)
  const handleAssignVehicle = async (orderId: string, vehicle: VehicleDetails) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/assign-vehicle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vehicle)
      });

      if (response.ok) {
        showToast(`وسیله نقلیه به رانندگی ${vehicle.driverName} به فاکتور سفارش تخصیص یافت.`, 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در تخصیص خودرو در سرور');
        showToast(`خطا در تخصیص خودرو: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 4b. Request transport from a shipping company
  const handleRequestTransport = async (orderId: string, shippingCompanyId: string, shippingAgency: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/request-transport`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shippingCompanyId, shippingAgency })
      });

      if (response.ok) {
        showToast(`سفارش با موفقیت جهت تامین کامیون به باربری «${shippingAgency}» ارجاع گردید.`, 'success');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت ارجاع باربری');
        showToast(`خطا در ارسال درخواست باربری: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };

  // 4c. Return order from shipping company back to sales manager
  const handleReturnOrderToSales = async (orderId: string, reason: string) => {
    try {
      const response = await fetch(`/api/orders/${orderId}/return-to-sales`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });

      if (response.ok) {
        showToast('سفارش با موفقیت استرداد گردید و به کارتابل مدیر فروش بازگشت.', 'info');
        refreshAllData();
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در استرداد سفارش');
        showToast(`خطا در استرداد سفارش: ${errorMsg}`, 'error');
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
    }
  };


  // 6. Complete Warehouse Loading & Issue Exit Permit (Called by Product Warehouse)
  const handleWarehouseLoad = async (orderId: string, warehouseData: any): Promise<boolean> => {
    try {
      const response = await fetch(`/api/orders/${orderId}/warehouse-load`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(warehouseData)
      });

      if (response.ok) {
        showToast(`📦 بارگیری انجام و برگ خروج شماره ${warehouseData.exitPermitNumber || ''} با موفقیت صادر گردید.`, 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت اطلاعات بارگیری انبار');
        showToast(`خطا در ثبت انبار: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  // 7. Security Gate Inspection & Final Clearance (Called by Security Gate)
  const handleSecurityClearance = async (orderId: string, securityData: any): Promise<boolean> => {
    try {
      const response = await fetch(`/api/orders/${orderId}/security-clearance`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(securityData)
      });

      if (response.ok) {
        showToast('🛡️ بازرسی حراست تایید و مجوز خروج از گیت کارخانه نهایی گردید.', 'success');
        refreshAllData();
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در ثبت ترخیص حراست');
        showToast(`خطا در ترخیص حراست: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای شبکه در ارتباط با سرور', 'error');
      return false;
    }
  };

  // Clear only transactions & orders (preserving user accounts, agents, products & shipping companies)
  const handleClearTransactions = async (): Promise<boolean> => {
    try {
      if ('caches' in window) {
        try {
          await caches.delete('tabarestan-api-cache-v1');
        } catch {}
      }
      const response = await fetch('/api/system/clear-transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store'
      });
      if (response.ok) {
        showToast('کلیه سفارشات، فاکتورها و لاگ‌های سیستم با موفقیت پاکسازی شدند.', 'success');
        setOrders([]);
        if ('caches' in window) {
          try {
            await caches.delete('tabarestan-api-cache-v1');
          } catch {}
        }
        await refreshAllData(true);
        return true;
      } else {
        const errorMsg = await getErrorMessage(response, 'خطا در پاکسازی تراکنش‌ها');
        showToast(`خطا در پاکسازی تراکنش‌ها: ${errorMsg}`, 'error');
        return false;
      }
    } catch (err) {
      showToast('خطای اتصال به سرور هنگام پاکسازی تراکنش‌ها', 'error');
      return false;
    }
  };

  // Reset demo application to original factory state
  const handleResetApp = () => {
    askConfirm(
      'بازنشانی اطلاعات پایگاه داده واقعی',
      'آیا مطمئن هستید که می‌خواهید تمام تراکنش‌های جاری را پاک کرده و جداول MariaDB و کش‌های Redis را به حالت پایدار اولیه کارخانه بازنشانی کنید؟',
      async () => {
        try {
          const response = await fetch('/api/system/reset-demo', {
            method: 'POST'
          });
          if (response.ok) {
            showToast('کل دیتابیس مجدداً بذرپاشی و بازنشانی دمو کامل شد!', 'success');
            refreshAllData();
          } else {
            showToast('خطا در ریست کارخانه اطلاعات در سرور', 'error');
          }
        } catch (err) {
          showToast('خطای اتصال با سرور هنگام ریست اطلاعات', 'error');
        }
      }
    );
  };

  const handleLogout = () => {
    // Immediately clear user session & state for 0ms instant UI reaction
    bootstrapEtagRef.current = null;
    localStorage.removeItem('tabarestan_user');
    localStorage.removeItem('tabarestan_token');
    setCurrentUser(null);
    setIsLocked(false);
    fetch('/api/auth/logout', { method: 'POST', headers: getAuthHeaders() }).catch(() => {});
    showToast('🔒 با موفقیت از حساب کاربری خود خارج شدید.', 'info');
  };

  if (!currentUser) {
    return (
      <div className="min-h-screen bg-slate-900 text-right dir-rtl font-sans pb-16">
        <LoginGate 
          onLoginSuccess={(user) => {
            localStorage.setItem('tabarestan_user', JSON.stringify(user));
            setCurrentUser(user);
            setActiveRole(user.role);
            if (user.mustChangePassword) {
              setIsChangePasswordModalOpen(true);
              showToast('⚠️ شما با رمز عبور موقت وارد شده‌اید؛ لطفاً کلمه عبور اختصاصی خود را تعیین نمایید.', 'info');
            }
            if (user.role === 'REPRESENTATIVE') {
              const allAgents = agents.length > 0 ? agents : PRESET_AGENTS;
              const matchedAgent = allAgents.find(a => 
                (user.agentCode && a.agentCode === user.agentCode) || 
                (user.fullName && (a.fullName === user.fullName || a.alias === user.fullName))
              );
              if (matchedAgent) {
                setSelectedAgent(matchedAgent.alias);
              }
            }
            refreshAllData(true);
          }} 
          showToast={showToast} 
          sandboxEnabled={sandboxEnabled}
          onToggleSandbox={handleToggleSandbox}
        />
        {/* Custom Toast Notification System */}
        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: -50, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95, y: -20 }}
              className={`fixed top-6 left-1/2 -translate-x-1/2 z-[9999] max-w-sm w-[90%] md:w-full bg-white rounded-xl shadow-2xl border p-4 font-sans text-right dir-rtl flex items-start gap-3 ${
                toast.type === 'success' ? 'border-emerald-250 shadow-emerald-100/40' :
                toast.type === 'error' ? 'border-rose-250 shadow-rose-100/40' : 'border-indigo-250 shadow-indigo-100/40'
              }`}
            >
              <div className={`p-2 rounded-lg shrink-0 ${
                toast.type === 'success' ? 'bg-emerald-50 text-emerald-600' :
                toast.type === 'error' ? 'bg-rose-50 text-rose-600' : 'bg-indigo-50 text-indigo-600'
              }`}>
                {toast.type === 'success' ? <CheckCircle2 className="w-5 h-5" /> :
                 toast.type === 'error' ? <ShieldAlert className="w-5 h-5" /> : <Info className="w-5 h-5" />}
              </div>
              <div className="flex-1 min-w-0 pr-1">
                <p className="text-xs font-bold text-slate-800 leading-normal">{toast.message}</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <InstallPwaPrompt />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-right dir-rtl font-sans selection:bg-emerald-100 selection:text-emerald-800 pb-16" id="app-root-wrapper">
      
      {/* Top Main Navigation Header */}
      <header className="bg-slate-950 text-white sticky top-0 z-50 shadow-lg border-b-2 border-slate-700" id="primary-header">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between min-h-16 py-2 sm:py-0 gap-2 sm:gap-4">
            
            {/* Header Brand */}
            <div className="flex items-center justify-between sm:justify-start gap-3">
              <div className="flex items-center gap-2.5">
                <div className="shrink-0 flex items-center justify-center p-1 bg-white rounded-xl shadow-xs" id="app-logo">
                  <TabarestanLogo className="w-7 h-7 sm:w-8 sm:h-8 text-emerald-700" />
                </div>
                <div>
                  <h1 className="text-xs sm:text-base font-black tracking-tight text-white">تولیدی صنایع سفال طبرستان</h1>
                  <p className="text-[10px] sm:text-[11px] text-slate-300 font-bold">سامانه جامع ثبت سفارشات و رهگیری</p>
                </div>
              </div>
            </div>

            {/* User Session Info / Exit */}
            {currentUser && (
              <div className="flex items-center justify-between sm:justify-start gap-2 text-xs bg-slate-900 border-2 border-slate-700 rounded-xl py-1.5 px-3 shadow-md">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-slate-200 text-xs">👤</span>
                  <span className="text-slate-200 flex items-center gap-1 truncate text-xs font-bold">
                    <strong className="text-white font-black truncate max-w-[120px] xs:max-w-[180px] sm:max-w-none">{currentUser.fullName}</strong>
                    <span className="text-emerald-400 font-black text-xs shrink-0">
                      ({
                        currentUser.role === 'SYSTEM_ADMIN' ? 'ادمین ارشد' :
                        currentUser.role === 'SALES_MANAGER' ? 'مدیر بازرگانی' :
                        currentUser.role === 'REPRESENTATIVE' ? 'نماینده فروش' :
                        currentUser.role === 'FACTORY_TRANSPORT' ? 'فروش کارخانه' :
                        currentUser.role === 'SHIPPING_COMPANY' ? 'باربری همکار' :
                        currentUser.role === 'PRODUCT_WAREHOUSE' ? 'انبار محصول' :
                        currentUser.role === 'SECURITY_GATE' ? 'انتظامات و حراست' : 'کاربر سیستم'
                      })
                    </span>
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleOpenEditProfile()}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white px-2.5 py-1 sm:px-3 rounded-lg transition-all cursor-pointer font-black text-xs flex items-center gap-1 shadow-xs border border-emerald-400"
                    title="مشاهده مشخصات و ویرایش اطلاعات پروفایل"
                  >
                    <User className="w-3.5 h-3.5 text-white stroke-[2.5]" />
                    <span>پروفایل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsChangePasswordModalOpen(true)}
                    className="bg-amber-500/20 hover:bg-amber-500 hover:text-slate-950 border border-amber-400 text-amber-300 px-2 py-1 rounded-lg text-xs font-black transition-colors"
                  >
                    رمز
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsLocked(true)}
                    className="bg-rose-500/20 hover:bg-rose-600 hover:text-white border border-rose-400 text-rose-300 px-2 py-1 rounded-lg text-xs font-black flex items-center gap-1 transition-all cursor-pointer"
                    title="قفل کردن سریع صفحه"
                  >
                    <Lock className="w-3 h-3 text-rose-300 stroke-[2.5]" />
                    <span className="hidden xs:inline">قفل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAutoLockSettingsOpen(true)}
                    className="bg-sky-500/20 hover:bg-sky-600 hover:text-white border border-sky-400 text-sky-300 px-2 py-1 rounded-lg text-xs font-black flex items-center gap-1 transition-all cursor-pointer"
                    title={`تنظیم زمان قفل خودکار (فعلی: ${autoLockMinutes > 0 ? autoLockMinutes + ' دقیقه' : 'غیرفعال'})`}
                  >
                    <Clock className="w-3 h-3 text-sky-300 stroke-[2.5]" />
                    <span>{autoLockMinutes > 0 ? `${autoLockMinutes}m` : 'خاموش'}</span>
                  </button>
                  <button
                    onClick={handleLogout}
                    className="bg-rose-600 hover:bg-rose-700 text-white px-2.5 py-1 rounded-lg text-xs font-black border border-rose-500 shadow-2xs transition-colors cursor-pointer"
                  >
                    خروج
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Forced / Reminder Password Change Banner */}
      {currentUser?.mustChangePassword && (
        <div className="bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 px-4 py-2.5 text-xs font-bold shadow-md border-b-2 border-amber-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-right dir-rtl" id="must-change-password-sticky-banner">
          <div className="flex items-center gap-2">
            <span className="text-base">⚠️</span>
            <span>
              <strong>یادآوری امنیتی:</strong> شما با رمز عبور موقت یا اولیه وارد شده‌اید. لطفاً جهت جلوگیری از دسترسی غیرمجاز و حفظ امنیت، کلمه عبور اختصاصی خود را تعیین نمایید.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsChangePasswordModalOpen(true)}
            className="bg-slate-950 hover:bg-slate-900 text-amber-300 px-3.5 py-1.5 rounded-xl text-xs font-black shadow-xs transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1.5"
          >
            <Lock className="w-3.5 h-3.5 text-amber-400" />
            <span>هم‌اکنون رمز عبور را تغییر دهید 🔑</span>
          </button>
        </div>
      )}

      {/* Role Play Tester Nav strictly visible for SYSTEM_ADMIN or when sandboxEnabled is active in development */}
      {!isProduction && (currentUser?.role === 'SYSTEM_ADMIN' || (sandboxEnabled && !currentUser)) && (
        <div className="bg-slate-800 text-slate-200 py-2 sm:py-2.5 border-b border-slate-700 shadow-inner" id="role-tester-bar">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="text-[10px] sm:text-[11px] text-slate-400 flex items-center justify-start sm:justify-end gap-1.5">
                <Info className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                <span>شبیه‌سازی نقش‌های مختلف:</span>
              </span>

              {/* Quick switches buttons - horizontal scrollable on mobile */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 max-w-full no-scrollbar justify-start sm:justify-end shrink-0" id="role-buttons-grid">
                
                {/* Role 1: Agent */}
                <button
                  onClick={() => setActiveRole('REPRESENTATIVE')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer shrink-0 ${
                    activeRole === 'REPRESENTATIVE'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-slate-700 text-slate-300 hover:bg-slate-650'
                  }`}
                  id="role-btn-rep"
                >
                  <Smartphone className="w-3 h-3" />
                  <span>۱. نمایندگی فروش</span>
                </button>

                {/* Role 2: Sales Manager */}
                <button
                  onClick={() => setActiveRole('SALES_MANAGER')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer shrink-0 ${
                    activeRole === 'SALES_MANAGER'
                      ? 'bg-amber-500 text-slate-900 shadow-sm'
                      : 'bg-slate-700 text-slate-300 hover:bg-slate-650'
                  }`}
                  id="role-btn-mgr"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  <span>۲. مدیریت بازرگانی</span>
                </button>

                {/* Role 3: Factory Logistics */}
                <button
                  onClick={() => setActiveRole('FACTORY_TRANSPORT')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer shrink-0 ${
                    activeRole === 'FACTORY_TRANSPORT'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-slate-700 text-slate-300 hover:bg-slate-650'
                  }`}
                  id="role-btn-factory"
                >
                  <Truck className="w-3 h-3" />
                  <span>۳. واحد فروش</span>
                </button>

                {/* Role 4: Shipping Company */}
                <button
                  onClick={() => setActiveRole('SHIPPING_COMPANY')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer shrink-0 ${
                    activeRole === 'SHIPPING_COMPANY'
                      ? 'bg-rose-600 text-white shadow-sm'
                      : 'bg-slate-700 text-slate-300 hover:bg-slate-650'
                  }`}
                  id="role-btn-shipping"
                >
                  <Truck className="w-3 h-3" />
                  <span>۴. پنل باربری‌ها</span>
                </button>

                {/* Role 5: Product Warehouse */}
                <button
                  onClick={() => setActiveRole('PRODUCT_WAREHOUSE')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer shrink-0 ${
                    activeRole === 'PRODUCT_WAREHOUSE'
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'bg-slate-700 text-slate-300 hover:bg-slate-650'
                  }`}
                  id="role-btn-warehouse"
                >
                  <Boxes className="w-3 h-3" />
                  <span>۵. انبار محصول</span>
                </button>

                {/* Role 6: Security Gate */}
                <button
                  onClick={() => setActiveRole('SECURITY_GATE')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer shrink-0 ${
                    activeRole === 'SECURITY_GATE'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'bg-slate-700 text-slate-300 hover:bg-slate-650'
                  }`}
                  id="role-btn-security"
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>۶. انتظامات و حراست</span>
                </button>

                {/* Role 7: Senior Software Admin */}
                <button
                  onClick={() => setActiveRole('SYSTEM_ADMIN')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer shrink-0 ${
                    activeRole === 'SYSTEM_ADMIN'
                      ? 'bg-purple-600 text-white shadow-sm'
                      : 'bg-purple-950/80 text-purple-200 border border-purple-800 hover:bg-purple-900'
                  }`}
                  id="role-btn-sysadmin"
                >
                  <ShieldAlert className="w-3 h-3 text-purple-300" />
                  <span>۷. ادمین ارشد</span>
                </button>

                {/* View 8: Infrastructure Docs */}
                <button
                  onClick={() => setActiveRole('INFRASTRUCTURE')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer shrink-0 ${
                    activeRole === 'INFRASTRUCTURE'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-slate-700 text-slate-300 hover:bg-slate-650'
                  }`}
                  id="role-btn-infra"
                >
                  <Layers className="w-3 h-3" />
                  <span>۸. زیرساخت</span>
                </button>

              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area Container with custom animations on transition */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-3 sm:mt-5" id="primary-main-container">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeRole}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            transition={{ duration: 0.2 }}
            id="role-render-anchor"
          >
            {activeRole === 'REPRESENTATIVE' && (
              <RepresentativeDashboard
                orders={orders}
                products={products}
                agents={agents}
                onCreateOrder={canCreateOrder && currentUser.role === 'REPRESENTATIVE' ? handleCreateOrder : undefined}
                onCancelOrder={handleCancelOrder}
                onEditOrder={handleEditOrder}
                onUpdatePaymentTracking={handleUpdatePaymentTracking}
                onUpdatePaymentReceipt={handleUpdatePaymentReceipt}
                onSaveLocation={handleUpdateOrderLocation}
                selectedAgent={selectedAgent}
                setSelectedAgent={setSelectedAgent}
                showToast={showToast}
                askConfirm={askConfirm}
                currentUser={currentUser}
                onOpenEditProfile={handleOpenEditProfile}
                sandboxEnabled={sandboxEnabled}
                articleStatementAllowed={articleConfig.allowed}
              />
            )}

            {activeRole === 'SALES_MANAGER' && (
              <ManagerDashboard
                currentUser={currentUser}
                articleStatementAllowed={articleConfig.allowed}
                readOnlyCommercial={currentUser.role !== 'SALES_MANAGER'}
                onCreateOrder={canCreateOrder && currentUser.role === 'SALES_MANAGER' ? handleCreateOrder : undefined}
                orders={orders}
                products={products}
                agents={agents}
                shippingCompanies={shippingCompanies}
                permanentDrivers={permanentDrivers}
                onApproveOrder={handleApproveOrder}
                onRejectOrder={handleRejectOrder}
                onApproveOrderEdit={handleApproveOrderEdit}
                onRejectOrderEdit={handleRejectOrderEdit}
                onDispatchToFactory={handleDispatchToFactory}
                onUpdateAllOrders={handleUpdateAllOrders}
                onAddProduct={handleCreateProduct}
                onToggleProduct={handleToggleProductStatus}
                onDeleteProduct={handleDeleteProduct}
                onUpdateProduct={handleUpdateProduct}
                onAddAgent={handleCreateAgent}
                onToggleAgent={handleToggleAgentStatus}
                onDeleteAgent={handleDeleteAgent}
                onUpdateAgent={handleUpdateAgent}
                onAddShippingCompany={handleCreateShippingCompany}
                onUpdateShippingCompany={handleUpdateShippingCompany}
                onToggleShippingCompany={handleToggleShippingCompanyStatus}
                onDeleteShippingCompany={handleDeleteShippingCompany}
                onAddPermanentDriver={handleAddPermanentDriver}
                onBulkImportPermanentDrivers={handleBulkImportPermanentDrivers}
                onUpdatePermanentDriver={handleUpdatePermanentDriver}
                onTogglePermanentDriver={handleTogglePermanentDriver}
                onDeletePermanentDriver={handleDeletePermanentDriver}
                onApproveAllOrders={handleApproveAllOrders}
                onDispatchAllToFactory={handleDispatchAllToFactory}
                onApplyOrderDiscount={handleApplyOrderDiscount}
                onSaveLocation={handleUpdateOrderLocation}
                showToast={showToast}
                askConfirm={askConfirm}
              />
            )}

            {activeRole === 'FACTORY_TRANSPORT' && (
              <FactoryDashboard
                orders={orders}
                shippingCompanies={shippingCompanies}
                products={products}
                permanentDrivers={permanentDrivers}
                onAssignVehicle={handleAssignVehicle}
                onRequestTransport={handleRequestTransport}
                onSaveLocation={handleUpdateOrderLocation}
                showToast={showToast}
                askConfirm={askConfirm}
              />
            )}

            {activeRole === 'SHIPPING_COMPANY' && (
              <ShippingCompanyDashboard
                orders={orders}
                shippingCompanies={shippingCompanies}
                products={products}
                permanentDrivers={permanentDrivers}
                onAssignVehicle={handleAssignVehicle}
                onReturnOrderToSales={handleReturnOrderToSales}
                onSaveLocation={handleUpdateOrderLocation}
                showToast={showToast}
                askConfirm={askConfirm}
                currentUser={currentUser}
                onOpenEditProfile={handleOpenEditProfile}
                sandboxEnabled={sandboxEnabled}
              />
            )}

            {activeRole === 'PRODUCT_WAREHOUSE' && (
              <WarehouseDashboard
                orders={orders}
                products={products}
                currentUser={currentUser}
                showToast={showToast}
                askConfirm={askConfirm}
                onWarehouseLoad={handleWarehouseLoad}
                onRefresh={refreshAllData}
              />
            )}

            {activeRole === 'SECURITY_GATE' && (
              <SecurityGateDashboard
                orders={orders}
                currentUser={currentUser}
                showToast={showToast}
                askConfirm={askConfirm}
                onSecurityClearance={handleSecurityClearance}
                onRefresh={refreshAllData}
              />
            )}

            {activeRole === 'SYSTEM_ADMIN' && (
              <SeniorAdminDashboard
                orders={orders}
                products={products}
                agents={agents}
                shippingCompanies={shippingCompanies}
                permanentDrivers={permanentDrivers}
                showToast={showToast}
                askConfirm={askConfirm}
                currentUser={currentUser}
                onAddProduct={handleCreateProduct}
                onToggleProduct={handleToggleProductStatus}
                onDeleteProduct={handleDeleteProduct}
                onUpdateProduct={handleUpdateProduct}
                onAddAgent={handleCreateAgent}
                onToggleAgent={handleToggleAgentStatus}
                onDeleteAgent={handleDeleteAgent}
                onUpdateAgent={handleUpdateAgent}
                onAddShippingCompany={handleCreateShippingCompany}
                onUpdateShippingCompany={handleUpdateShippingCompany}
                onToggleShippingCompany={handleToggleShippingCompanyStatus}
                onDeleteShippingCompany={handleDeleteShippingCompany}
                onAddPermanentDriver={handleAddPermanentDriver}
                onBulkImportPermanentDrivers={handleBulkImportPermanentDrivers}
                onUpdatePermanentDriver={handleUpdatePermanentDriver}
                onTogglePermanentDriver={handleTogglePermanentDriver}
                onDeletePermanentDriver={handleDeletePermanentDriver}
                onApproveOrder={handleApproveOrder}
                onRejectOrder={handleRejectOrder}
                onDispatchToFactory={handleDispatchToFactory}
                onUpdateAllOrders={handleUpdateAllOrders}
                onApproveAllOrders={handleApproveAllOrders}
                onDispatchAllToFactory={handleDispatchAllToFactory}
                onSaveLocation={handleUpdateOrderLocation}
                onClearTransactions={handleClearTransactions}
                sandboxEnabled={sandboxEnabled}
                onToggleSandbox={handleToggleSandbox}
                articleStatementAllowed={articleConfig.allowed}
              />
            )}

            {activeRole === 'INFRASTRUCTURE' && (
              <InfrastructureInfo />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Custom Toast Notification System */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -50, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95, y: -20 }}
            className={`fixed top-6 left-1/2 -translate-x-1/2 z-[9999] max-w-sm w-[90%] md:w-full bg-white rounded-xl shadow-2xl border p-4 font-sans text-right dir-rtl flex items-start gap-3 ${
              toast.type === 'success' ? 'border-emerald-250 shadow-emerald-100/40' :
              toast.type === 'error' ? 'border-rose-250 shadow-rose-100/40' : 'border-indigo-250 shadow-indigo-100/40'
            }`}
            id="global-toast"
          >
            <div className={`p-2 rounded-lg shrink-0 ${
              toast.type === 'success' ? 'bg-emerald-50 text-emerald-600' :
              toast.type === 'error' ? 'bg-rose-50 text-rose-600' : 'bg-indigo-50 text-indigo-600'
            }`}>
              {toast.type === 'success' ? <CheckCircle2 className="w-5 h-5" /> :
               toast.type === 'error' ? <ShieldAlert className="w-5 h-5" /> : <Info className="w-5 h-5" />}
            </div>
            <div className="flex-1 min-w-0 pr-1">
              <p className="text-xs font-bold text-slate-800 leading-normal">{toast.message}</p>
            </div>
            <button
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Change Password Modal */}
      <AnimatePresence>
        {isChangePasswordModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm" id="change-password-modal-overlay">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-slate-800 text-white rounded-2xl border border-slate-700 p-6 max-w-sm w-full shadow-2xl text-right dir-rtl space-y-4 font-sans"
              id="change-password-modal-box"
            >
              <div className="flex items-center gap-2 border-b border-slate-700 pb-3 justify-end">
                <h3 className="text-xs sm:text-sm font-black text-amber-500">تغییر کلمه عبور حساب کاربری</h3>
                <Lock className="w-5 h-5 text-amber-500" />
              </div>

              {currentUser?.mustChangePassword && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5 text-[11px] text-amber-300 leading-relaxed text-right">
                  ⚠️ جهت امنیت حساب کاربری، شما با رمز عبور موقت یا اولیه وارد شده‌اید و تعیین کلمه عبور اختصاصی الزامی است.
                </div>
              )}

              {/* Prominent Inline Error Banner - always legible inside the modal */}
              {passwordError && (
                <div className="bg-rose-500/20 border border-rose-500/50 rounded-xl p-3 text-xs text-rose-300 flex flex-col gap-2 text-right animate-shake" id="modal-password-error">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                    <span className="leading-relaxed font-bold">{passwordError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="self-end text-[11px] font-bold text-amber-300 hover:text-amber-200 underline cursor-pointer transition-colors"
                  >
                    خروج و ورود مجدد به حساب کاربری ←
                  </button>
                </div>
              )}

              <form onSubmit={handleChangePasswordSubmit} className="space-y-3.5 text-right font-sans">
                <div>
                  <label className="block text-slate-300 text-[10px] mb-1 font-bold">نام و نام خانوادگی:</label>
                  <input
                    type="text"
                    value={currentUser?.fullName || ''}
                    disabled
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-400 font-sans cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 text-[10px] mb-1 font-bold">کلمه عبور فعلی: <span className="text-rose-500">*</span></label>
                  <input
                    type="password"
                    placeholder="******"
                    value={currentPassword}
                    onChange={(e) => { setCurrentPassword(e.target.value); setPasswordError(null); }}
                    disabled={isPasswordSubmitting}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white text-left font-mono focus:outline-none focus:ring-1 focus:ring-amber-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-slate-300 text-[10px] mb-1 font-bold">کلمه عبور جدید (حداقل ۶ کاراکتر): <span className="text-rose-500">*</span></label>
                  <input
                    type="password"
                    placeholder="******"
                    value={newPassword}
                    onChange={(e) => { setNewPassword(e.target.value); setPasswordError(null); }}
                    disabled={isPasswordSubmitting}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white text-left font-mono focus:outline-none focus:ring-1 focus:ring-amber-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-slate-300 text-[10px] mb-1 font-bold">تکرار کلمه عبور جدید: <span className="text-rose-500">*</span></label>
                  <input
                    type="password"
                    placeholder="******"
                    value={confirmPassword}
                    onChange={(e) => { setConfirmPassword(e.target.value); setPasswordError(null); }}
                    disabled={isPasswordSubmitting}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white text-left font-mono focus:outline-none focus:ring-1 focus:ring-amber-500"
                    required
                  />
                </div>

                <div className="flex gap-2 pt-3 border-t border-slate-700">
                  <button
                    type="submit"
                    disabled={isPasswordSubmitting}
                    className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black py-2 px-3 rounded text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow"
                  >
                    <span>{isPasswordSubmitting ? 'در حال ثبت...' : 'بروزرسانی کلمه عبور'}</span>
                  </button>
                  {currentUser?.mustChangePassword ? (
                    <button
                      type="button"
                      onClick={handleLogout}
                      disabled={isPasswordSubmitting}
                      className="bg-slate-700 hover:bg-rose-900/60 text-slate-300 hover:text-rose-200 font-bold py-2 px-3 rounded text-xs transition-colors cursor-pointer"
                      title="خروج از حساب فعلی و بازگشت به صفحه ورود"
                    >
                      خروج
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setIsChangePasswordModalOpen(false);
                        setCurrentPassword('');
                        setNewPassword('');
                        setConfirmPassword('');
                        setPasswordError(null);
                      }}
                      disabled={isPasswordSubmitting}
                      className="bg-slate-700 hover:bg-slate-600 text-white font-bold py-2 px-3 rounded text-xs transition-colors cursor-pointer"
                    >
                      انصراف
                    </button>
                  )}
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Profile (Phone & Address) Modal */}
      <AnimatePresence>
        {isEditProfileModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-md" id="edit-profile-modal-overlay">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-slate-900 text-white rounded-2xl border border-slate-700 p-6 max-w-lg w-full shadow-2xl text-right dir-rtl space-y-4 font-sans"
              id="edit-profile-modal-box"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <button
                  type="button"
                  onClick={() => setIsEditProfileModalOpen(false)}
                  className="text-slate-400 hover:text-white transition-colors cursor-pointer p-1"
                >
                  <X className="w-5 h-5" />
                </button>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm sm:text-base font-black text-emerald-400">📱📍 ویرایش آدرس و شماره تلفن همراه</h3>
                  <User className="w-5 h-5 text-emerald-400" />
                </div>
              </div>

              {/* Target Entity Selector (ONLY for Sales Managers) */}
              {(currentUser?.role === 'SALES_MANAGER' || activeRole === 'SALES_MANAGER') && (
                <div className="bg-slate-800/90 p-1.5 rounded-xl border border-slate-700 flex items-center gap-1 text-xs">
                  {currentUser && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileTargetCategory('USER');
                        setProfilePhone(currentUser.phoneNumber || '');
                        if (currentUser.role === 'REPRESENTATIVE' && currentUser.agentCode) {
                          const ag = agents.find(a => a.agentCode === currentUser.agentCode);
                          setProfileAddress(ag?.address || '');
                        } else if (currentUser.role === 'SHIPPING_COMPANY' && currentUser.shippingCompanyId) {
                          const sc = shippingCompanies.find(s => s.id === currentUser.shippingCompanyId);
                          setProfileAddress(sc?.address || '');
                        } else {
                          setProfileAddress('');
                        }
                      }}
                      className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center cursor-pointer ${
                        profileTargetCategory === 'USER' ? 'bg-emerald-600 text-white shadow' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      👤 حساب کاربر فعلی
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileTargetCategory('AGENT');
                      if (agents.length > 0) {
                        const firstAg = agents.find(a => a.id === selectedAgentForProfile) || agents[0];
                        setSelectedAgentForProfile(firstAg.id);
                        setProfilePhone(firstAg.phoneNumber || '');
                        setProfileAddress(firstAg.address || '');
                      }
                    }}
                    className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center cursor-pointer ${
                      profileTargetCategory === 'AGENT' ? 'bg-emerald-600 text-white shadow' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    🏢 نمایندگی فروش
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileTargetCategory('SHIPPING');
                      if (shippingCompanies.length > 0) {
                        const firstSc = shippingCompanies.find(s => s.id === selectedShippingForProfile) || shippingCompanies[0];
                        setSelectedShippingForProfile(firstSc.id);
                        setProfilePhone(firstSc.phoneNumber || '');
                        setProfileAddress(firstSc.address || '');
                      }
                    }}
                    className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center cursor-pointer ${
                      profileTargetCategory === 'SHIPPING' ? 'bg-emerald-600 text-white shadow' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    🚛 شرکت باربری
                  </button>
                </div>
              )}

              {/* Read-only Role Banner for standard users */}
              {currentUser?.role !== 'SALES_MANAGER' && activeRole !== 'SALES_MANAGER' && (
                <div className="bg-slate-800/60 p-2.5 rounded-xl border border-slate-700/70 text-[11px] text-slate-300 text-right">
                  <span>نقش حساب کاربری شما: <strong className="text-white">
                    {currentUser?.role === 'REPRESENTATIVE' || profileTargetCategory === 'AGENT' ? '🏢 نمایندگی رسمی فروش' :
                     currentUser?.role === 'SHIPPING_COMPANY' || profileTargetCategory === 'SHIPPING' ? '🚛 شرکت حمل و نقل همکار' :
                     currentUser?.role === 'FACTORY_TRANSPORT' ? '🏭 فروش کارخانه' : '👤 کاربر سیستم'}
                  </strong></span>
                </div>
              )}

              <form onSubmit={handleUpdateProfileSubmit} className="space-y-3.5 text-right font-sans">
                {/* USER MODE DETAILS */}
                {profileTargetCategory === 'USER' && currentUser && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-800/50 p-3 rounded-xl border border-slate-750">
                    <div>
                      <label className="block text-slate-400 text-[10px] mb-1 font-bold">نام و نام خانوادگی:</label>
                      <input
                        type="text"
                        value={currentUser.fullName}
                        disabled
                        className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-300 font-sans cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 text-[10px] mb-1 font-bold">نقش حساب:</label>
                      <input
                        type="text"
                        value={
                          currentUser.role === 'REPRESENTATIVE' ? 'نمایندگی رسمی فروش' :
                          currentUser.role === 'SHIPPING_COMPANY' ? 'شرکت حمل و نقل همکار' :
                          currentUser.role === 'SALES_MANAGER' ? 'مدیریت فروش' :
                          currentUser.role === 'FACTORY_TRANSPORT' ? 'فروش کارخانه' : 'کاربر سیستم'
                        }
                        disabled
                        className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-300 font-sans cursor-not-allowed"
                      />
                    </div>
                  </div>
                )}

                {/* AGENT SELECTOR DROPDOWN (ONLY FOR SALES MANAGERS) */}
                {profileTargetCategory === 'AGENT' && (currentUser?.role === 'SALES_MANAGER' || activeRole === 'SALES_MANAGER') && (
                  <div>
                    <label className="block text-slate-300 text-xs mb-1 font-bold">انتخاب نمایندگی جهت ویرایش آدرس و همراه:</label>
                    <select
                      value={selectedAgentForProfile}
                      onChange={(e) => {
                        const agId = e.target.value;
                        setSelectedAgentForProfile(agId);
                        const ag = agents.find(a => a.id === agId);
                        if (ag) {
                          setProfilePhone(ag.phoneNumber || '');
                          setProfileAddress(ag.address || '');
                        }
                      }}
                      className="w-full bg-slate-800 border border-emerald-500/50 text-white rounded-xl px-3 py-2 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500 font-sans cursor-pointer"
                    >
                      {agents.map((ag) => (
                        <option key={ag.id} value={ag.id}>
                          {ag.alias || ag.fullName} (کد تفصیلی: {ag.agentCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* AGENT IDENTITY INFO BADGE */}
                {profileTargetCategory === 'AGENT' && (() => {
                  const targetAg = agents.find(a => a.id === selectedAgentForProfile || a.agentCode === currentUser?.agentCode) || agents[0];
                  if (!targetAg) return null;
                  return (
                    <div className="bg-slate-800/80 p-3 rounded-xl border border-emerald-500/30 text-xs space-y-1.5 text-right">
                      <div className="flex items-center justify-between text-emerald-400 font-bold">
                        <span>نمایندگی: <strong className="text-white">{targetAg.alias || targetAg.fullName}</strong></span>
                        <span className="font-mono text-[11px] bg-emerald-950 px-2 py-0.5 rounded border border-emerald-700 text-emerald-300">کد: {targetAg.agentCode}</span>
                      </div>
                      {targetAg.province && (
                        <p className="text-[11px] text-slate-300">
                          📍 حوزه فعالیت: <strong className="text-white">{targetAg.province} {targetAg.city ? `- ${targetAg.city}` : ''}</strong>
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* SHIPPING COMPANY SELECTOR DROPDOWN (ONLY FOR SALES MANAGERS) */}
                {profileTargetCategory === 'SHIPPING' && (currentUser?.role === 'SALES_MANAGER' || activeRole === 'SALES_MANAGER') && (
                  <div>
                    <label className="block text-slate-300 text-xs mb-1 font-bold">انتخاب شرکت باربری جهت ویرایش آدرس و همراه:</label>
                    <select
                      value={selectedShippingForProfile}
                      onChange={(e) => {
                        const scId = e.target.value;
                        setSelectedShippingForProfile(scId);
                        const sc = shippingCompanies.find(s => s.id === scId);
                        if (sc) {
                          setProfilePhone(sc.phoneNumber || '');
                          setProfileAddress(sc.address || '');
                        }
                      }}
                      className="w-full bg-slate-800 border border-emerald-500/50 text-white rounded-xl px-3 py-2 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500 font-sans cursor-pointer"
                    >
                      {shippingCompanies.map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          {sc.name} (کد: {sc.code}) - مدیر: {sc.managerName || 'نامشخص'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-slate-200 text-xs mb-1 font-bold">
                    شماره تلفن همراه جهت هماهنگی و تماس: <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="09121111111"
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(e.target.value)}
                    disabled={isProfileSubmitting}
                    className="w-full bg-slate-950 border-2 border-emerald-500/60 rounded-xl px-3 py-2 text-xs text-emerald-300 placeholder:text-slate-500 text-left font-mono font-bold focus:outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20 shadow-inner transition-all"
                    required
                  />
                  <p className="text-[10px] text-slate-400 mt-1">این شماره جهت هماهنگی بارهای سفال طبرستان، تماس رانندگان و صدور حواله استفاده می‌شود.</p>
                </div>

                <div>
                  <label className="block text-slate-200 text-xs mb-1 font-bold">آدرس دقیق دفتر / انبار تخلیه بار / پایانه باربری:</label>
                  <textarea
                    rows={3}
                    placeholder="استان، شهر، خیابان اصلی، پلاک، نشانی کامل انبار یا پایانه باربری..."
                    value={profileAddress}
                    onChange={(e) => setProfileAddress(e.target.value)}
                    disabled={isProfileSubmitting}
                    className="w-full bg-slate-950 border-2 border-emerald-500/60 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500 text-right font-sans font-bold focus:outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20 leading-relaxed shadow-inner transition-all"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">آدرس دقیق جهت درج در برگ ترخیص، حواله انبار و بارنامه صادر شده توسط کارخانه ثبت می‌گردد.</p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setIsEditProfileModalOpen(false)}
                    disabled={isProfileSubmitting}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                  >
                    انصراف
                  </button>
                  <button
                    type="submit"
                    disabled={isProfileSubmitting}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isProfileSubmitting ? 'در حال ثبت...' : '💾 ثبت و ذخیره تغییرات'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Custom Confirmation Dialog Modal */}
      <AnimatePresence>
        {confirmConfig && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm" id="global-confirm-overlay">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 25 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 25 }}
              className="bg-white rounded-2xl border border-slate-200/80 p-6 max-w-md w-full shadow-2xl text-right dir-rtl space-y-4"
              id="global-confirm-modal"
            >
              <div className="flex items-center gap-2.5 text-slate-850">
                <ShieldAlert className="w-5 h-5 text-indigo-600 shrink-0" />
                <h3 className="text-sm font-extrabold text-slate-900">{confirmConfig.title}</h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed text-justify pr-1">{confirmConfig.message}</p>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setConfirmConfig(null)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-600 py-1.5 px-3.5 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={() => {
                    confirmConfig.onConfirm();
                    setConfirmConfig(null);
                  }}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white py-1.5 px-4.5 rounded-lg text-xs font-bold transition-colors cursor-pointer shadow-sm"
                >
                  تأیید می‌کنم
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Lock Screen Overlay */}
      <LockScreenOverlay
        isLocked={isLocked}
        currentUser={currentUser}
        onUnlock={() => setIsLocked(false)}
        onLogout={() => {
          setIsLocked(false);
          handleLogout();
        }}
        onShowToast={showToast}
      />

      {/* Auto Lock Settings Modal */}
      <AutoLockSettingsModal
        isOpen={isAutoLockSettingsOpen}
        onClose={() => setIsAutoLockSettingsOpen(false)}
        currentMinutes={autoLockMinutes}
        onSaveMinutes={handleSaveAutoLockMinutes}
      />

      {/* PWA Floating Install Prompt */}
      <InstallPwaPrompt />
    </div>
  );
}
