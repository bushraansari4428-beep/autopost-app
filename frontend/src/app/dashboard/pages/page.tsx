'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  RefreshCw,
  Youtube,
  BadgeDollarSign,
  Settings2,
  Pencil,
  UserCheck,
  Link2,
  BarChart3,
  Trash2,
  Search,
  Copy,
  Check,
  Shield,
  Globe,
  Calendar,
  KeyRound,
  Filter,
  X,
  Users,
  TrendingUp,
  Video,
  Heart,
  MessageCircle,
  Eye,
  MapPin,
  Loader2,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Layers,
} from 'lucide-react';
import ToastContainer, { ToastMessage } from '@/components/Toast';
import ConfirmModal from '@/components/ConfirmModal';

export default function FacebookPagesPage() {
  const [pages, setPages] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Search & filter state for Connected Pages grid
  const [pageSearchQuery, setPageSearchQuery] = useState('');
  const [pageStatusFilter, setPageStatusFilter] = useState<'ALL' | 'ACTIVE' | 'CM'>('ALL');
  const [copiedAppId, setCopiedAppId] = useState<string | null>(null);
  const [isSyncingChannels, setIsSyncingChannels] = useState(false);

  const addToast = (message: string, type: 'success' | 'error' | 'info') => {
    const id = Date.now().toString() + Math.random().toString();
    setToasts(prev => [...prev, { id, message, type }]);
  };

  const removeToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  const handleCopyAppId = (appId: string) => {
    navigator.clipboard.writeText(appId);
    setCopiedAppId(appId);
    setTimeout(() => setCopiedAppId(null), 1800);
  };

  // Real-time statistics modal state
  const [selectedStatsPage, setSelectedStatsPage] = useState<any>(null);
  const [statsData, setStatsData] = useState<any>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  // Add Single Page form state
  const [name, setName] = useState('');
  const [pageId, setPageId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // 1-Click Facebook OAuth & Multi-Meta-App state
  const [isConnectingOAuth, setIsConnectingOAuth] = useState(false);
  const [metaApps, setMetaApps] = useState<any[]>([]);
  const [loadingMetaApps, setLoadingMetaApps] = useState(true);
  const [selectedMetaAppFilter, setSelectedMetaAppFilter] = useState<string>('ALL');
  const [selectedOAuthAppId, setSelectedOAuthAppId] = useState<string>('911473734693149');

  // Inline Developer ID / App Name quick-rename state
  const [inlineEditingAppId, setInlineEditingAppId] = useState<string | null>(null);
  const [inlineOwnerIdName, setInlineOwnerIdName] = useState<string>('');
  const [inlineAppName, setInlineAppName] = useState<string>('');
  const [isSavingInline, setIsSavingInline] = useState(false);

  // Add / Edit Meta Developer App Modal state
  const [showMetaAppModal, setShowMetaAppModal] = useState(false);
  const [editingMetaApp, setEditingMetaApp] = useState<any | null>(null);
  const [metaFormSlot, setMetaFormSlot] = useState<number>(2);
  const [metaFormAppName, setMetaFormAppName] = useState<string>('');
  const [metaFormOwnerIdName, setMetaFormOwnerIdName] = useState<string>('');
  const [metaFormAppId, setMetaFormAppId] = useState<string>('');
  const [metaFormAppSecret, setMetaFormAppSecret] = useState<string>('');
  const [metaFormPageIds, setMetaFormPageIds] = useState<string[]>([]);
  const [isSavingMetaApp, setIsSavingMetaApp] = useState(false);
  const [metaAppFormError, setMetaAppFormError] = useState<string>('');

  // Content Monetization (CM) Scanner state
  const [isScanningCM, setIsScanningCM] = useState(false);

  // YouTube channels state
  const [youtubeChannels, setYoutubeChannels] = useState<any[]>([]);

  const fetchMetaApps = async () => {
    setLoadingMetaApps(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch('/api/pages/meta-apps', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setMetaApps(data);
        if (data.length > 0 && !selectedOAuthAppId) {
          setSelectedOAuthAppId(data[0].appId);
        }
      }
    } catch (err) {
      console.error('Failed to fetch Meta Developer Apps:', err);
    } finally {
      setLoadingMetaApps(false);
    }
  };

  const openAddMetaAppModal = () => {
    setEditingMetaApp(null);
    setMetaFormSlot(metaApps.length + 1);
    setMetaFormAppName(`Meta App #${metaApps.length + 1}`);
    setMetaFormOwnerIdName('');
    setMetaFormAppId('');
    setMetaFormAppSecret('');
    setMetaFormPageIds([]);
    setMetaAppFormError('');
    setShowMetaAppModal(true);
  };

  const openEditMetaAppModal = (app: any) => {
    setEditingMetaApp(app);
    setMetaFormSlot(app.slotNumber || 1);
    setMetaFormAppName(app.appName || '');
    setMetaFormOwnerIdName(app.ownerIdName || '');
    setMetaFormAppId(app.appId || '');
    setMetaFormAppSecret('');
    setMetaFormPageIds((app.connectedPages || []).map((p: any) => p.id));
    setMetaAppFormError('');
    setShowMetaAppModal(true);
  };

  const handleSaveMetaAppModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingMetaApp(true);
    setMetaAppFormError('');
    try {
      const token = localStorage.getItem('token');
      if (editingMetaApp) {
        const res = await fetch(`/api/pages/meta-apps/${editingMetaApp.id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            slotNumber: metaFormSlot,
            appName: metaFormAppName,
            ownerIdName: metaFormOwnerIdName,
            appId: metaFormAppId,
            appSecret: metaFormAppSecret || undefined,
            assignPageIds: metaFormPageIds
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          addToast(data.message, 'success');
          setShowMetaAppModal(false);
          fetchMetaApps();
          fetchPages();
        } else {
          setMetaAppFormError(data.message || 'Failed to update Meta Developer App.');
        }
      } else {
        const res = await fetch('/api/pages/meta-apps', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            slotNumber: metaFormSlot,
            appName: metaFormAppName,
            ownerIdName: metaFormOwnerIdName,
            appId: metaFormAppId,
            appSecret: metaFormAppSecret
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          addToast(data.message, 'success');
          setShowMetaAppModal(false);
          fetchMetaApps();
          fetchPages();
        } else {
          setMetaAppFormError(data.message || 'Failed to add Meta Developer App.');
        }
      }
    } catch (err: any) {
      setMetaAppFormError(err.message || 'Network error while saving Meta App.');
    } finally {
      setIsSavingMetaApp(false);
    }
  };

  const handleInlineSaveOwnerId = async (app: any) => {
    if (!inlineOwnerIdName.trim()) return;
    setIsSavingInline(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/pages/meta-apps/${app.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          ownerIdName: inlineOwnerIdName.trim(),
          appName: inlineAppName.trim() || app.appName
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        addToast(`Developer ID & App Name saved: ${inlineOwnerIdName.trim()}`, 'success');
        setInlineEditingAppId(null);
        fetchMetaApps();
        fetchPages();
      } else {
        addToast(data.message || 'Failed to save Developer ID name', 'error');
      }
    } catch (err: any) {
      addToast(`Error: ${err.message}`, 'error');
    } finally {
      setIsSavingInline(false);
    }
  };

  const initiateFacebookOAuth = (targetAppId?: string) => {
    const appId =
      (typeof targetAppId === 'string' && targetAppId) ||
      selectedOAuthAppId ||
      metaApps[0]?.appId ||
      '911473734693149';
    localStorage.setItem('pending_meta_app_id', appId);
    const redirectUri = encodeURIComponent(window.location.origin + '/dashboard/pages');
    const scope = encodeURIComponent('pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_metadata');
    const stateParam = encodeURIComponent(appId);
    const oauthUrl = `https://www.facebook.com/v19.0/dialog/oauth?client_id=${appId}&redirect_uri=${redirectUri}&scope=${scope}&response_type=code&state=${stateParam}`;
    window.location.href = oauthUrl;
  };

  const handleOAuthCode = async (code: string, stateAppId?: string | null) => {
    setIsConnectingOAuth(true);
    try {
      const token = localStorage.getItem('token');
      const redirectUri = window.location.origin + '/dashboard/pages';
      const resolvedMetaAppId =
        stateAppId || localStorage.getItem('pending_meta_app_id') || selectedOAuthAppId || '911473734693149';
      const res = await fetch('/api/pages/facebook/oauth-callback', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ code, redirectUri, metaAppId: resolvedMetaAppId })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        addToast(
          `Connected via ${data.metaAppName || 'Meta App'}! ${data.pagesImported} new pages added, ${data.pagesUpdated} updated for ${data.accountName}.`,
          'success'
        );
        fetchPages();
        fetchMetaApps();
      } else {
        addToast(`Facebook Connection Failed: ${data.message || 'Unknown error'}`, 'error');
      }
    } catch (err: any) {
      console.error('Failed to handle OAuth callback:', err);
      addToast(`OAuth Error: ${err.message}`, 'error');
    } finally {
      setIsConnectingOAuth(false);
      localStorage.removeItem('pending_meta_app_id');
      window.history.replaceState({}, '', window.location.pathname);
    }
  };

  const handleScanMonetization = async () => {
    setIsScanningCM(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch('/api/pages/check-monetization', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        }
      });
      const data = await res.json();
      if (res.ok) {
        if (data.newInvitesDetected > 0) {
          addToast(`Mubarak Ho! ${data.newInvitesDetected} Content Monetization invite(s) detected! WhatsApp alert sent.`, 'success');
        } else {
          addToast(`Checked ${data.totalChecked} pages. No new CM invites right now.`, 'info');
        }
        fetchPages();
      } else {
        addToast(data.message || 'Failed to scan CM status', 'error');
      }
    } catch (err: any) {
      addToast(`Error scanning: ${err.message}`, 'error');
    } finally {
      setIsScanningCM(false);
    }
  };

  const fetchYoutubeChannels = async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/pages/youtube-channels?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache',
        }
      });
      if (res.ok) {
        const data = await res.json();
        setYoutubeChannels(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Failed to fetch YouTube channels:', err);
    }
  };

  const handleLinkYoutubeChannel = async (targetPageId: string, youtubeChannelId: string | null) => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/pages/${targetPageId}/link-youtube`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ youtubeChannelId })
      });
      if (res.ok) {
        const matched = youtubeChannels.find((c: any) => c.id === youtubeChannelId);
        setPages(prev =>
          prev.map(p => {
            if (p.id === targetPageId) {
              return { ...p, youtubeChannelId: youtubeChannelId || null, youtubeChannelName: matched ? matched.name : null };
            }
            if (youtubeChannelId && p.youtubeChannelId === youtubeChannelId) {
              return { ...p, youtubeChannelId: null, youtubeChannelName: null };
            }
            return p;
          })
        );
        addToast(
          youtubeChannelId && matched
            ? `Linked to YouTube: ${matched.name}`
            : 'YouTube channel unlinked',
          'success'
        );
        fetchPages();
      } else {
        addToast('Failed to update YouTube link', 'error');
      }
    } catch (err: any) {
      addToast(`Error: ${err.message}`, 'error');
    }
  };

  const handleAutoLinkYoutube = async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch('/api/pages/auto-link-youtube', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-cache',
        }
      });
      const data = await res.json();
      if (res.ok && data.success) {
        addToast(
          data.linkedCount > 0
            ? `Auto-linked ${data.linkedCount} page(s) to matching YouTube channels`
            : 'All matching YouTube channels are already linked',
          'success'
        );
        await fetchPages();
        await fetchYoutubeChannels();
      }
    } catch (err: any) {
      addToast(`Error: ${err.message}`, 'error');
    }
  };

  const handleSyncChannels = async () => {
    setIsSyncingChannels(true);
    try {
      addToast('Syncing YouTube channels & pages...', 'info');
      await fetchYoutubeChannels();
      await fetchPages();
      addToast('YouTube channels synced successfully!', 'success');
    } catch (err: any) {
      addToast(`Sync error: ${err.message}`, 'error');
    } finally {
      setIsSyncingChannels(false);
    }
  };

  const fetchPages = async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/pages?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache',
        }
      });
      if (res.ok) {
        const data = await res.json();
        setPages(data);
      }
      fetchYoutubeChannels();
    } catch (err) {
      console.error('Failed to fetch pages:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPages();
    fetchMetaApps();
    fetchYoutubeChannels();

    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const code = urlParams.get('code');
      const stateAppId = urlParams.get('state');
      const fbError = urlParams.get('error') || urlParams.get('error_description');

      if (fbError) {
        addToast(`Facebook Login Notice: ${fbError}`, 'error');
        window.history.replaceState({}, '', window.location.pathname);
      } else if (code) {
        handleOAuthCode(code, stateAppId);
      }
    }
  }, []);

  const deletePage = async (id: string) => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/pages/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        addToast('Facebook Page disconnected successfully', 'success');
        fetchPages();
        fetchMetaApps();
      } else {
        const errData = await res.json().catch(() => ({}));
        addToast(`Failed to delete page: ${errData.message || 'Server error'}`, 'error');
      }
    } catch (err: any) {
      console.error('Failed to delete page:', err);
      addToast(`Error deleting page: ${err.message}`, 'error');
    }
  };

  const openPageStats = async (page: any) => {
    setSelectedStatsPage(page);
    setStatsData(null);
    setLoadingStats(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/pages/${page.id}/statistics`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setStatsData(data);
      } else {
        console.error('Failed to retrieve statistics');
      }
    } catch (err: any) {
      console.error('Error fetching page statistics:', err);
    } finally {
      setLoadingStats(false);
    }
  };

  const handleAddPage = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg('');

    const payload: any = { name, pageId, accessToken };

    try {
      const token = localStorage.getItem('token');
      const res = await fetch('/api/pages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        setShowModal(false);
        setName('');
        setPageId('');
        setAccessToken('');
        addToast('Facebook Page linked successfully', 'success');
        fetchPages();
        fetchMetaApps();
      } else {
        const errText = await res.text();
        setErrorMsg('Error: ' + errText);
      }
    } catch (err: any) {
      console.error('Failed to add facebook page', err);
      setErrorMsg('Network error: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Summary metrics for the top KPI bar
  const summaryStats = useMemo(() => {
    const activeCount = pages.filter((p: any) => p.status === 'ACTIVE').length;
    const cmCount = pages.filter((p: any) => p.hasContentMonetization).length;
    const ytCount = pages.filter((p: any) => !!p.youtubeChannelId).length;
    return { activeCount, cmCount, ytCount };
  }, [pages]);

  const activeFilterApp = useMemo(() => {
    if (selectedMetaAppFilter === 'ALL') return null;
    return metaApps.find((a: any) => a.appId === selectedMetaAppFilter) || null;
  }, [selectedMetaAppFilter, metaApps]);

  const filteredPages = useMemo(() => {
    return pages.filter((p: any) => {
      if (selectedMetaAppFilter !== 'ALL' && (p.metaAppId || '911473734693149') !== selectedMetaAppFilter) {
        return false;
      }
      if (pageStatusFilter === 'ACTIVE' && p.status !== 'ACTIVE') {
        return false;
      }
      if (pageStatusFilter === 'CM' && !p.hasContentMonetization) {
        return false;
      }
      if (pageSearchQuery.trim()) {
        const q = pageSearchQuery.toLowerCase();
        const nameMatch = (p.name || '').toLowerCase().includes(q);
        const idMatch = (p.pageId || '').toLowerCase().includes(q);
        const testerMatch = (p.connectedAccountName || '').toLowerCase().includes(q);
        const appMatch = (p.metaAppName || '').toLowerCase().includes(q);
        if (!nameMatch && !idMatch && !testerMatch && !appMatch) return false;
      }
      return true;
    });
  }, [pages, selectedMetaAppFilter, pageStatusFilter, pageSearchQuery]);

  return (
    <div className="max-w-[1440px] mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 space-y-6">
      {/* ===================================================================== */}
      {/* 1. ENTERPRISE HEADER & PRIMARY OAUTH BAR                              */}
      {/* ===================================================================== */}
      <header className="space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-blue-500/20 border border-blue-400/20">
                <Globe className="w-4.5 h-4.5 text-white" />
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                Facebook Pages
              </h1>
            </div>
            <p className="text-slate-400 text-xs sm:text-sm pl-11.5">
              Manage your Meta Developer Apps, Tester IDs, and connected Facebook Pages with live analytics.
            </p>
          </div>

          {/* Primary Connection Cluster */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Segmented Meta App Selector + 1-Click Connect */}
            <div className="flex items-center bg-slate-900/95 border border-blue-500/40 rounded-xl p-1 shadow-lg shadow-blue-950/40">
              {metaApps.length > 0 && (
                <select
                  value={selectedOAuthAppId}
                  onChange={(e) => setSelectedOAuthAppId(e.target.value)}
                  className="h-8 bg-slate-950 text-blue-300 text-xs font-semibold px-3 rounded-lg border border-slate-800 focus:outline-none focus:border-blue-500 mr-1.5 cursor-pointer max-w-[230px] sm:max-w-[280px] truncate"
                  title="Select which Meta Developer App to connect your Facebook ID with"
                >
                  {metaApps.map((app: any) => (
                    <option key={app.id} value={app.appId}>
                      App #{app.slotNumber}: {app.appName} ({app.ownerIdName})
                    </option>
                  ))}
                </select>
              )}
              <button
                onClick={() => initiateFacebookOAuth(selectedOAuthAppId)}
                disabled={isConnectingOAuth}
                className="h-8 px-4 rounded-lg bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs sm:text-sm shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                title="Connect any Facebook Account in 1-Click using the selected Meta Developer App"
              >
                {isConnectingOAuth ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Linking Facebook...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-3.5 h-3.5 fill-current shrink-0" viewBox="0 0 24 24">
                      <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                    </svg>
                    <span>Connect Facebook (1-Click)</span>
                  </>
                )}
              </button>
            </div>

            <button
              onClick={() => setShowModal(true)}
              className="h-10 px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white font-semibold text-xs sm:text-sm shadow-lg shadow-[#1877F2]/25 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Single Page</span>
            </button>
          </div>
        </div>

        {/* Unified KPI Overview & Operations Command Bar */}
        <div className="bg-slate-900/75 backdrop-blur-xl border border-slate-800/90 rounded-2xl px-4 py-3 shadow-lg flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* Left: Executive Metrics Strip */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-indigo-400" />
              <span className="text-slate-400 font-medium">Meta Apps</span>
              <span className="text-white font-bold font-mono">{metaApps.length}</span>
            </div>
            <div className="hidden sm:block w-px h-4 bg-slate-800" />
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-slate-400 font-medium">Connected Pages</span>
              <span className="text-white font-bold font-mono">{pages.length}</span>
              <span className="text-[11px] text-emerald-400 font-semibold bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded-md">
                {summaryStats.activeCount} Active
              </span>
            </div>
            <div className="hidden sm:block w-px h-4 bg-slate-800" />
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span className="text-slate-400 font-medium">CM Unlocked</span>
              <span className="text-amber-300 font-bold font-mono">{summaryStats.cmCount}</span>
            </div>
            <div className="hidden sm:block w-px h-4 bg-slate-800" />
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-red-400" />
              <span className="text-slate-400 font-medium">YT Linked</span>
              <span className="text-red-300 font-bold font-mono">{summaryStats.ytCount}</span>
            </div>
          </div>

          {/* Right: Operations Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleScanMonetization}
              disabled={isScanningCM}
              className="h-9 px-3.5 rounded-xl bg-gradient-to-r from-yellow-400 via-amber-500 to-yellow-600 hover:from-yellow-300 hover:to-amber-500 text-black font-extrabold text-xs shadow-md shadow-yellow-500/20 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              title="Scan Facebook Graph API across all connected pages for Content Monetization (CM) tool invites and send WhatsApp notifications"
            >
              {isScanningCM ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <BadgeDollarSign className="w-4 h-4" />
              )}
              <span>{isScanningCM ? 'Scanning CM...' : 'Scan CM Invites'}</span>
            </button>

            <button
              onClick={handleSyncChannels}
              disabled={isSyncingChannels}
              className="h-9 px-3.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 hover:border-slate-600 text-slate-200 font-semibold text-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
              title="Refresh YouTube channels and pages from database"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-blue-400 ${isSyncingChannels ? 'animate-spin' : ''}`} />
              <span>Sync Channels</span>
            </button>

            {youtubeChannels.length > 0 && (
              <button
                onClick={handleAutoLinkYoutube}
                className="h-9 px-3.5 rounded-xl bg-red-600/15 hover:bg-red-600/25 border border-red-500/35 text-red-300 font-semibold text-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                title="Automatically link Facebook Pages to matching YouTube Channels"
              >
                <Youtube className="w-3.5 h-3.5 text-red-400" />
                <span>Auto-Link YouTube</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* ===================================================================== */}
      {/* 2. MULTI-APP LOAD BALANCER PANEL                                      */}
      {/* ===================================================================== */}
      <section className="bg-slate-900/75 backdrop-blur-xl border border-slate-800/90 rounded-2xl p-5 sm:p-6 shadow-2xl space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-2.5 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[10px] font-bold uppercase tracking-widest">
                Multi-App Load Balancer
              </span>
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                Meta Developer Apps & Connected Pages
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              See which Facebook ID each Meta Developer App is built on, rename IDs anytime, and track how many running pages are linked to each app.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {selectedMetaAppFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedMetaAppFilter('ALL')}
                className="h-9 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5 text-blue-400" />
                <span>Show All Pages ({pages.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={openAddMetaAppModal}
              className="h-9 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-xs font-bold shadow-lg shadow-indigo-500/20 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Meta Developer App</span>
            </button>
          </div>
        </div>

        {loadingMetaApps ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="rounded-2xl bg-slate-950/70 border border-slate-800/80 p-5 space-y-4 animate-pulse">
                <div className="flex justify-between">
                  <div className="h-5 w-24 bg-slate-800 rounded-md" />
                  <div className="h-6 w-20 bg-slate-800 rounded-lg" />
                </div>
                <div className="h-5 w-40 bg-slate-800 rounded" />
                <div className="h-14 w-full bg-slate-900 rounded-xl" />
                <div className="h-28 w-full bg-slate-900 rounded-xl" />
                <div className="h-9 w-full bg-slate-800 rounded-xl" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {metaApps.map((app: any) => {
              const isSelectedFilter = selectedMetaAppFilter === app.appId;
              const isEditingThisInline = inlineEditingAppId === app.id;

              return (
                <div
                  key={app.id}
                  className={`rounded-2xl border transition-all flex flex-col justify-between overflow-hidden ${
                    isSelectedFilter
                      ? 'bg-indigo-950/35 border-indigo-500 shadow-lg shadow-indigo-500/15 ring-1 ring-indigo-500/30'
                      : 'bg-slate-950/85 border-slate-800/90 hover:border-slate-700'
                  }`}
                >
                  <div className="p-5 space-y-4">
                    {/* Card Top Meta Row */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-blue-300 font-mono text-[10px] font-bold uppercase tracking-wider">
                          META APP #{app.slotNumber}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px] font-semibold flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          {app.activePagesCount} Running / {app.connectedPagesCount} {app.connectedPagesCount === 1 ? 'Page' : 'Pages'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => openEditMetaAppModal(app)}
                        className="h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 text-[11px] font-medium transition cursor-pointer shrink-0 flex items-center gap-1"
                        title="Edit Meta App details, Secret, or assigned pages"
                      >
                        <Settings2 className="w-3 h-3 text-slate-400" />
                        <span>Edit App</span>
                      </button>
                    </div>

                    {/* App Name & App ID */}
                    <div>
                      <h3
                        className="text-base font-bold text-white truncate"
                        title={app.appName}
                      >
                        {app.appName}
                      </h3>
                      <div className="flex items-center gap-1.5 mt-1">
                        <span className="text-[11px] text-slate-500 font-mono">
                          App ID: <span className="text-slate-300">{app.appId}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyAppId(app.appId)}
                          className="text-slate-500 hover:text-blue-400 transition p-0.5 rounded cursor-pointer"
                          title="Copy App ID"
                        >
                          {copiedAppId === app.appId ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Developer Facebook ID Box (With 1-Click Inline Rename & Save) */}
                    <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800/80 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Built On Facebook Developer ID
                        </span>
                        {!isEditingThisInline && (
                          <button
                            type="button"
                            onClick={() => {
                              setInlineEditingAppId(app.id);
                              setInlineOwnerIdName(app.ownerIdName || '');
                              setInlineAppName(app.appName || '');
                            }}
                            className="text-[11px] text-amber-400 hover:text-amber-300 font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Rename ID</span>
                          </button>
                        )}
                      </div>

                      {isEditingThisInline ? (
                        <div className="space-y-2 pt-1">
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-0.5">
                              Developer Facebook ID Name:
                            </label>
                            <input
                              type="text"
                              value={inlineOwnerIdName}
                              onChange={(e) => setInlineOwnerIdName(e.target.value)}
                              placeholder="e.g. Noor Ali Main FB ID"
                              className="w-full bg-slate-950 border border-amber-500/50 rounded-lg px-2.5 py-1.5 text-xs text-white font-semibold focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-0.5">
                              Meta App Label / Name:
                            </label>
                            <input
                              type="text"
                              value={inlineAppName}
                              onChange={(e) => setInlineAppName(e.target.value)}
                              placeholder="e.g. Noor (Meta App #1)"
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none"
                            />
                          </div>
                          <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setInlineEditingAppId(null)}
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleInlineSaveOwnerId(app)}
                              disabled={isSavingInline}
                              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {isSavingInline ? 'Saving...' : 'Save'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                          <UserCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="truncate">{app.ownerIdName || 'Not Named (Click Rename ID)'}</span>
                        </div>
                      )}
                    </div>

                    {/* Connected Pages Mini-List */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold uppercase tracking-wider text-slate-400">
                          Connected Pages ({app.connectedPagesCount})
                        </span>
                        {app.connectedPagesCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedMetaAppFilter(isSelectedFilter ? 'ALL' : app.appId)
                            }
                            className={`flex items-center gap-1 font-semibold cursor-pointer px-2 py-0.5 rounded-md transition ${
                              isSelectedFilter
                                ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                                : 'text-blue-400 hover:text-blue-300 hover:bg-blue-500/10'
                            }`}
                          >
                            <Filter className="w-3 h-3" />
                            <span>{isSelectedFilter ? 'Filtered' : 'Filter Grid'}</span>
                          </button>
                        )}
                      </div>

                      {app.connectedPages && app.connectedPages.length > 0 ? (
                        <div className="h-32 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
                          {app.connectedPages.map((pg: any) => (
                            <div
                              key={pg.id}
                              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/75 border border-slate-800/70 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    pg.status === 'ACTIVE' ? 'bg-emerald-400' : 'bg-yellow-400'
                                  }`}
                                />
                                <span className="text-slate-200 font-medium truncate">
                                  {pg.name}
                                </span>
                              </div>
                              {pg.connectedAccountName ? (
                                <span className="text-[10px] text-slate-400 bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800 shrink-0 truncate max-w-[105px]">
                                  ID: {pg.connectedAccountName}
                                </span>
                              ) : (
                                <span className="text-[10px] text-emerald-400 font-mono shrink-0">
                                  Running
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="h-32 flex items-center justify-center rounded-xl bg-slate-900/40 border border-dashed border-slate-800 text-center text-[11px] text-slate-500 px-4">
                          No pages connected to this Meta App yet.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="px-5 py-3 bg-slate-900/50 border-t border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => initiateFacebookOAuth(app.appId)}
                      disabled={isConnectingOAuth}
                      className="w-full h-9 px-3 rounded-xl bg-gradient-to-r from-blue-600/90 to-indigo-600/90 hover:from-blue-500 hover:to-indigo-500 text-white font-semibold text-xs shadow-md flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Link2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Connect Tester ID Pages to App #{app.slotNumber} (1-Click)</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* 3. CONNECTED FACEBOOK PAGES DIRECTORY & FILTER BAR                    */}
      {/* ===================================================================== */}
      <section className="space-y-4 pt-1">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-bold text-white tracking-tight">
              Connected Facebook Pages
            </h2>
            <span className="px-2.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 font-mono">
              {filteredPages.length}
            </span>
            {activeFilterApp && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-xs font-semibold">
                <span>App #{activeFilterApp.slotNumber}: {activeFilterApp.appName}</span>
                <button
                  type="button"
                  onClick={() => setSelectedMetaAppFilter('ALL')}
                  className="hover:text-white cursor-pointer"
                  title="Clear Meta App filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            )}
          </div>

          {/* Search & Status Filter Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={pageSearchQuery}
                onChange={(e) => setPageSearchQuery(e.target.value)}
                placeholder="Search page, ID, or tester..."
                className="h-9 w-full sm:w-64 bg-slate-900/90 border border-slate-800 rounded-xl pl-8.5 pr-8 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500/60 transition"
              />
              {pageSearchQuery && (
                <button
                  type="button"
                  onClick={() => setPageSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center bg-slate-900/90 border border-slate-800 rounded-xl p-0.5 text-xs">
              {(
                [
                  { key: 'ALL', label: 'All' },
                  { key: 'ACTIVE', label: 'Active' },
                  { key: 'CM', label: 'CM Unlocked' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setPageStatusFilter(tab.key)}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap ${
                    pageStatusFilter === tab.key
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Pages Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {loading ? (
            [1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-5 space-y-4 animate-pulse">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full bg-slate-800 shrink-0" />
                  <div className="space-y-2 flex-1">
                    <div className="h-4 w-36 bg-slate-800 rounded" />
                    <div className="h-3 w-24 bg-slate-800 rounded" />
                  </div>
                </div>
                <div className="h-44 w-full bg-slate-950/60 rounded-xl" />
                <div className="h-6 w-full bg-slate-800/50 rounded" />
              </div>
            ))
          ) : filteredPages.length === 0 ? (
            <div className="col-span-full bg-slate-900/50 border border-dashed border-slate-800 rounded-2xl text-center py-14 px-6 space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-800/80 flex items-center justify-center mx-auto text-slate-400">
                <Globe className="w-6 h-6" />
              </div>
              <div>
                <p className="text-base font-bold text-white">No Facebook Pages found</p>
                <p className="text-xs text-slate-400 mt-1">
                  {selectedMetaAppFilter !== 'ALL' || pageSearchQuery || pageStatusFilter !== 'ALL'
                    ? 'Try clearing your active filters or search query.'
                    : 'Click "Connect Facebook (1-Click)" above to authorize your pages.'}
                </p>
              </div>
              {(selectedMetaAppFilter !== 'ALL' || pageSearchQuery || pageStatusFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMetaAppFilter('ALL');
                    setPageSearchQuery('');
                    setPageStatusFilter('ALL');
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition cursor-pointer"
                >
                  Reset All Filters
                </button>
              )}
            </div>
          ) : (
            filteredPages.map((page) => {
              const connectDate = new Date(page.createdAt || Date.now());
              const formattedConnectDate = connectDate.toLocaleDateString('en-US', {
                day: 'numeric',
                month: 'short',
                year: 'numeric'
              });

              const totalValidityDays = 90;
              const msPerDay = 1000 * 60 * 60 * 24;
              const daysElapsed = Math.max(0, Math.floor((Date.now() - connectDate.getTime()) / msPerDay));
              const remainingDays = Math.max(0, totalValidityDays - daysElapsed);
              const percentRemaining = Math.min(100, Math.max(0, (remainingDays / totalValidityDays) * 100));

              return (
                <div
                  key={page.id}
                  onClick={() => openPageStats(page)}
                  className="bg-slate-900/80 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-lg hover:border-blue-500/60 hover:shadow-2xl hover:shadow-blue-500/10 transition-all duration-200 cursor-pointer flex flex-col justify-between group overflow-hidden"
                >
                  <div>
                    {/* Card Header */}
                    <div className="p-5 pb-3.5 flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-12 h-12 rounded-full bg-gradient-to-tr from-[#1877F2]/40 to-[#1877F2]/10 border-2 border-[#1877F2]/40 flex items-center justify-center text-white font-bold text-lg shadow-md relative overflow-hidden shrink-0 group-hover:border-[#1877F2] transition-all">
                          <span className="absolute inset-0 flex items-center justify-center text-blue-300 font-black text-lg pointer-events-none">
                            {page.name.charAt(0).toUpperCase()}
                          </span>
                          <img
                            src={`https://graph.facebook.com/${page.pageId}/picture?type=large${page.accessToken ? `&access_token=${page.accessToken}` : ''}`}
                            alt={page.name}
                            className="w-full h-full object-cover rounded-full z-10 transition-transform duration-300 group-hover:scale-110"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        </div>
                        <div className="min-w-0">
                          <h3
                            className="text-base font-bold text-white group-hover:text-blue-400 transition-colors truncate"
                            title={page.name}
                          >
                            {page.name}
                          </h3>
                          <p className="text-slate-400 text-[11px] font-mono truncate mt-0.5">
                            ID: {page.pageId}
                          </p>
                        </div>
                      </div>

                      <span
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/80 group-hover:bg-blue-600/20 text-slate-400 group-hover:text-blue-300 border border-slate-700/70 group-hover:border-blue-500/40 text-[11px] font-semibold transition"
                        title="Click card to view live analytics"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        <span>Stats</span>
                      </span>
                    </div>

                    {/* Status & Tier Badges */}
                    <div className="px-5 pb-3.5 flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                        App #{page.metaAppSlot || 1}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                          page.status === 'ACTIVE'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                            : 'bg-yellow-500/10 text-yellow-400 border-yellow-500/25'
                        }`}
                      >
                        {page.status}
                      </span>
                      {page.hasContentMonetization && (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-gradient-to-r from-amber-400 to-yellow-500 text-black border border-amber-300 shadow-sm flex items-center gap-1">
                          <BadgeDollarSign className="w-3 h-3" />
                          <span>CM Unlocked</span>
                        </span>
                      )}
                    </div>

                    {/* Structured Key-Value Metadata Box */}
                    <div className="mx-5 mb-4 rounded-xl bg-slate-950/75 border border-slate-800/80 divide-y divide-slate-800/60 text-xs">
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-slate-400 font-medium flex items-center gap-1.5 shrink-0">
                          <Shield className="w-3.5 h-3.5 text-indigo-400" />
                          <span>Meta Dev App</span>
                        </span>
                        <span className="text-indigo-300 font-semibold text-[11px] bg-indigo-500/10 px-2 py-0.5 rounded-md border border-indigo-500/20 truncate max-w-[170px]">
                          {page.metaAppName || 'Noor (Meta App #1)'}
                        </span>
                      </div>

                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-slate-400 font-medium flex items-center gap-1.5 shrink-0">
                          <UserCheck className="w-3.5 h-3.5 text-amber-400" />
                          <span>Developer ID</span>
                        </span>
                        <span className="text-amber-300 font-semibold text-[11px] bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20 truncate max-w-[170px]">
                          {page.metaAppOwnerIdName || 'Primary Developer ID'}
                        </span>
                      </div>

                      {page.connectedAccountName && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <span className="text-slate-400 font-medium flex items-center gap-1.5 shrink-0">
                            <Users className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Tester FB ID</span>
                          </span>
                          <span className="text-emerald-300 font-semibold text-[11px] bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20 truncate max-w-[170px]">
                            {page.connectedAccountName}
                          </span>
                        </div>
                      )}

                      <div
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-slate-400 font-medium flex items-center gap-1.5 shrink-0">
                          <Youtube className="w-3.5 h-3.5 text-red-400" />
                          <span>YouTube Shorts</span>
                        </span>
                        <select
                          value={page.youtubeChannelId || ''}
                          onChange={(e) => handleLinkYoutubeChannel(page.id, e.target.value || null)}
                          className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border focus:outline-none cursor-pointer max-w-[170px] truncate transition ${
                            page.youtubeChannelId
                              ? 'bg-red-500/15 text-red-300 border-red-500/30'
                              : 'bg-slate-900 text-slate-400 border-slate-700/80 hover:border-slate-600'
                          }`}
                        >
                          <option value="" className="bg-slate-950 text-slate-400">Not Linked</option>
                          {page.youtubeChannelId && (
                            <option value={page.youtubeChannelId} className="bg-slate-950 text-emerald-400 font-bold">
                              ✓ {page.youtubeChannelName || youtubeChannels.find((c: any) => c.id === page.youtubeChannelId)?.name || 'Linked Channel'}
                            </option>
                          )}
                          {youtubeChannels
                            .filter((ch: any) => {
                              if (page.youtubeChannelId === ch.id) return false;
                              const isLinkedToAnotherPage = pages.some(
                                (otherPage: any) => otherPage.id !== page.id && otherPage.youtubeChannelId === ch.id
                              );
                              return !isLinkedToAnotherPage;
                            })
                            .map((ch: any) => (
                              <option key={ch.id} value={ch.id} className="bg-slate-950 text-white">
                                {ch.name}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-slate-400 font-medium flex items-center gap-1.5 shrink-0">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>Attached Date</span>
                        </span>
                        <span className="text-slate-200 font-semibold text-[11px] font-mono">
                          {formattedConnectDate}
                        </span>
                      </div>

                      {/* Token Validity Health Bar */}
                      <div className="px-3.5 py-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-400 font-medium flex items-center gap-1.5">
                            <KeyRound className="w-3.5 h-3.5 text-blue-400" />
                            <span>Token Validity</span>
                          </span>
                          <span
                            className={`font-semibold px-2 py-0.5 rounded-md text-[11px] ${
                              remainingDays <= 10
                                ? 'bg-red-500/20 text-red-400 border border-red-500/35 animate-pulse'
                                : 'bg-blue-500/15 text-blue-300 border border-blue-500/25'
                            }`}
                          >
                            Expires in {remainingDays} {remainingDays === 1 ? 'day' : 'days'}
                          </span>
                        </div>
                        <div className="w-full bg-slate-800/80 rounded-full h-1.5 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              remainingDays <= 10
                                ? 'bg-red-500'
                                : 'bg-gradient-to-r from-blue-500 to-indigo-500'
                            }`}
                            style={{ width: `${percentRemaining}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="px-5 py-3 bg-slate-950/50 border-t border-slate-800/80 flex items-center justify-between gap-2">
                    <span className="text-emerald-400 font-semibold flex items-center gap-1.5 text-xs">
                      <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                      <span>Active</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteConfirmId(page.id);
                      }}
                      className="text-red-400 hover:text-red-300 font-semibold px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 rounded-lg border border-red-500/20 transition text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* ===================================================================== */}
      {/* REAL-TIME STATISTICS ANALYTICS MODAL                                  */}
      {/* ===================================================================== */}
      {selectedStatsPage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/80 backdrop-blur-md overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-[#0b0f19] border border-slate-800 rounded-3xl w-full max-w-5xl my-8 overflow-hidden shadow-2xl shadow-blue-500/10 max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="p-5 sm:p-6 bg-[#070911] border-b border-slate-800/80 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-12 h-12 rounded-full border border-blue-500/40 relative overflow-hidden shrink-0 bg-blue-500/20 flex items-center justify-center text-white font-bold text-lg">
                  <span>{selectedStatsPage.name.charAt(0).toUpperCase()}</span>
                  <img
                    src={`https://graph.facebook.com/${selectedStatsPage.pageId}/picture?type=large${selectedStatsPage.accessToken ? `&access_token=${selectedStatsPage.accessToken}` : ''}`}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover rounded-full"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-xl sm:text-2xl font-extrabold text-white truncate">{selectedStatsPage.name}</h2>
                    <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      LIVE GRAPH API SYNC
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 font-mono mt-1">
                    Page ID: {selectedStatsPage.pageId} • AutoPost Connected
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedStatsPage(null)}
                className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 overflow-y-auto custom-scrollbar flex-1 space-y-7 bg-gradient-to-br from-[#0a0d16] via-[#06080d] to-[#0a0d16]">
              {loadingStats ? (
                <div className="py-24 text-center space-y-4">
                  <div className="w-14 h-14 border-4 border-blue-500/20 border-t-blue-500 rounded-full animate-spin mx-auto" />
                  <p className="text-base font-bold text-white">Syncing Real-Time Statistics from Facebook Graph API...</p>
                  <p className="text-xs text-slate-500 font-mono">Querying live follower numbers, Reach & Engagement, video metrics & demographics</p>
                </div>
              ) : statsData ? (
                <>
                  {/* Section 1: Followers & Audience Growth */}
                  <div>
                    <h3 className="text-xs font-bold text-blue-400 uppercase tracking-wider mb-3 flex items-center gap-2">
                      <Users className="w-4 h-4" />
                      <span>Real-Time Followers & Audience Growth</span>
                    </h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div className="bg-[#0f1422] p-5 rounded-2xl border border-slate-800/80">
                        <p className="text-slate-400 text-[11px] font-bold uppercase mb-1">Total Followers</p>
                        <p className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">{statsData.followers.total.toLocaleString()}</p>
                        <p className="text-emerald-400 text-xs font-semibold mt-2 flex items-center gap-1">
                          <TrendingUp className="w-3.5 h-3.5" />
                          <span>{statsData.followers.growthRate} vs last month</span>
                        </p>
                      </div>
                      <div className="bg-[#0f1422] p-5 rounded-2xl border border-slate-800/80">
                        <p className="text-slate-400 text-[11px] font-bold uppercase mb-1">Net Followers</p>
                        <p className="text-2xl sm:text-3xl font-extrabold text-emerald-400 tracking-tight">+{statsData.followers.netFollowers.toLocaleString()}</p>
                        <p className="text-slate-400 text-xs mt-2">Last 28 Days real trend</p>
                      </div>
                      <div className="bg-[#0f1422] p-5 rounded-2xl border border-slate-800/80">
                        <p className="text-slate-400 text-[11px] font-bold uppercase mb-1">New Followers</p>
                        <p className="text-2xl sm:text-3xl font-extrabold text-blue-400 tracking-tight">+{statsData.followers.newFollowers.toLocaleString()}</p>
                        <p className="text-slate-400 text-xs mt-2">Organic brand additions</p>
                      </div>
                      <div className="bg-[#0f1422] p-5 rounded-2xl border border-slate-800/80">
                        <p className="text-slate-400 text-[11px] font-bold uppercase mb-1">Page Likes / Fans</p>
                        <p className="text-2xl sm:text-3xl font-extrabold text-purple-400 tracking-tight">{statsData.followers.likes.toLocaleString()}</p>
                        <p className="text-slate-400 text-xs mt-2">Verified fan base</p>
                      </div>
                    </div>
                  </div>

                  {/* Section 2: Reach & Engagement Breakdown */}
                  <div>
                    <h3 className="text-xs font-bold text-indigo-400 uppercase tracking-wider mb-3 flex items-center gap-2">
                      <Sparkles className="w-4 h-4" />
                      <span>Reach & Engagement Analytics</span>
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="bg-gradient-to-r from-blue-900/25 to-[#0f1422] p-6 rounded-2xl border border-blue-500/20 flex items-center justify-between">
                        <div>
                          <p className="text-slate-300 text-xs font-bold uppercase mb-1">Total Reach (Impressions)</p>
                          <p className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight my-1">{statsData.reachAndEngagement.totalReach.toLocaleString()}</p>
                          <p className="text-blue-300 text-xs">Unique audience members served your video content</p>
                        </div>
                        <Eye className="w-9 h-9 text-blue-400/60 shrink-0" />
                      </div>
                      <div className="bg-gradient-to-r from-purple-900/25 to-[#0f1422] p-6 rounded-2xl border border-purple-500/20 flex items-center justify-between">
                        <div>
                          <p className="text-slate-300 text-xs font-bold uppercase mb-1">Engagement Rate & Interactions</p>
                          <div className="flex items-baseline gap-3 my-1">
                            <span className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">{statsData.reachAndEngagement.engagementRate}</span>
                            <span className="text-purple-300 font-bold text-sm">({statsData.reachAndEngagement.engagedUsers.toLocaleString()} engaged)</span>
                          </div>
                          <p className="text-purple-300 text-xs">{statsData.reachAndEngagement.interactions.toLocaleString()} total likes, shares, comments & clicks</p>
                        </div>
                        <TrendingUp className="w-9 h-9 text-purple-400/60 shrink-0" />
                      </div>
                    </div>
                  </div>

                  {/* Section 3: Video Performance Hub */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <h3 className="text-xs font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-2">
                        <Video className="w-4 h-4" />
                        <span>Video Performance & Auto-Post Insights</span>
                      </h3>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-400 bg-slate-900 px-2.5 py-1 rounded-lg border border-slate-800">
                          Total FB Videos: {statsData.videoPerformance.totalVideos}
                        </span>
                        <span className="text-[11px] font-mono text-blue-400 bg-blue-900/20 px-2.5 py-1 rounded-lg border border-blue-900/50">
                          AutoPost Synced: {statsData.autoPostUploads}
                        </span>
                      </div>
                    </div>
                    <div className="bg-[#0f1422] p-6 rounded-2xl border border-slate-800/80">
                      <div className="grid grid-cols-3 gap-6 pb-6 border-b border-slate-800/60 text-center">
                        <div>
                          <p className="text-slate-400 text-xs font-semibold mb-1">Total Video Views</p>
                          <p className="text-2xl font-extrabold text-white">{statsData.videoPerformance.totalViews.toLocaleString()}</p>
                        </div>
                        <div>
                          <p className="text-slate-400 text-xs font-semibold mb-1">Total Reactions</p>
                          <p className="text-2xl font-extrabold text-rose-400 flex items-center justify-center gap-1.5">
                            <span>{statsData.videoPerformance.totalReactions.toLocaleString()}</span>
                            <Heart className="w-4 h-4 fill-rose-400" />
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-400 text-xs font-semibold mb-1">Total Comments</p>
                          <p className="text-2xl font-extrabold text-amber-400 flex items-center justify-center gap-1.5">
                            <span>{statsData.videoPerformance.totalComments.toLocaleString()}</span>
                            <MessageCircle className="w-4 h-4" />
                          </p>
                        </div>
                      </div>

                      {statsData.videoPerformance.recentVideos && statsData.videoPerformance.recentVideos.length > 0 ? (
                        <div className="mt-5">
                          <p className="text-xs font-bold text-slate-400 uppercase mb-3">Recent Live Videos on Page</p>
                          <div className="space-y-2 max-h-56 overflow-y-auto custom-scrollbar pr-2">
                            {statsData.videoPerformance.recentVideos.map((vid: any, i: number) => (
                              <div key={vid.id || i} className="p-3 bg-slate-950/70 rounded-xl border border-slate-800/70 flex items-center justify-between hover:border-slate-700 transition">
                                <div className="flex-1 min-w-0 pr-4">
                                  <p className="text-sm font-semibold text-slate-200 truncate">{vid.title}</p>
                                  <p className="text-[11px] text-slate-500 font-mono">ID: {vid.id} • Published: {new Date(vid.createdTime).toLocaleDateString()}</p>
                                </div>
                                <div className="flex items-center gap-4 text-xs shrink-0">
                                  <span className="font-bold bg-blue-500/15 text-blue-300 px-2.5 py-1 rounded-lg border border-blue-500/30">
                                    {vid.views?.toLocaleString() || 0} Views
                                  </span>
                                  <span className="text-slate-400 w-16 text-right flex items-center justify-end gap-1">
                                    <Heart className="w-3 h-3 text-rose-400" />
                                    {vid.likes?.toLocaleString() || 0}
                                  </span>
                                  <span className="text-slate-400 w-16 text-right flex items-center justify-end gap-1">
                                    <MessageCircle className="w-3 h-3 text-amber-400" />
                                    {vid.comments?.toLocaleString() || 0}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="mt-6 text-center text-slate-500 text-sm">
                          No recent videos available. Graph API might not have returned data yet.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Section 4: Audience Demographics & Top Locations */}
                  <div>
                    <h3 className="text-xs font-bold text-purple-400 uppercase tracking-wider mb-3 flex items-center gap-2">
                      <Globe className="w-4 h-4" />
                      <span>Audience Demographics & Top Locations</span>
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {/* Top Countries & Cities */}
                      <div className="bg-[#0f1422] p-6 rounded-2xl border border-slate-800/80 space-y-5">
                        {statsData.demographics.topCountries?.length > 0 ? (
                          <>
                            <div>
                              <p className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-3">Top Countries by Followers</p>
                              <div className="space-y-3">
                                {statsData.demographics.topCountries.map((c: any, i: number) => (
                                  <div key={c.code || i} className="space-y-1">
                                    <div className="flex justify-between text-xs font-semibold">
                                      <span className="text-slate-200">{c.country}</span>
                                      <span className="text-blue-400">{c.percentage}% {c.count ? `(${c.count.toLocaleString()})` : ''}</span>
                                    </div>
                                    <div className="w-full bg-slate-800/80 rounded-full h-2 overflow-hidden">
                                      <div className="bg-gradient-to-r from-blue-500 to-cyan-400 h-full rounded-full" style={{ width: `${c.percentage}%` }} />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>

                            {statsData.demographics.topCities?.length > 0 && (
                              <div className="pt-4 border-t border-slate-800/60">
                                <p className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">Top Global Cities</p>
                                <div className="flex flex-wrap gap-2">
                                  {statsData.demographics.topCities.map((city: any, i: number) => (
                                    <span key={i} className="bg-slate-950/80 border border-slate-800 text-slate-300 text-xs font-semibold px-3 py-1 rounded-xl inline-flex items-center gap-1">
                                      <MapPin className="w-3 h-3 text-blue-400" />
                                      {city.city} ({city.percentage}%)
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="flex flex-col items-center justify-center h-full min-h-[200px] text-slate-500 text-sm">
                            <Globe className="w-10 h-10 mb-3 opacity-40" />
                            <p>No location data available from Facebook.</p>
                          </div>
                        )}
                      </div>

                      {/* Gender & Age Breakdown */}
                      <div className="bg-[#0f1422] p-6 rounded-2xl border border-slate-800/80 flex flex-col justify-between">
                        {statsData.demographics.genderAndAge ? (
                          <div>
                            <p className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-4">Gender & Age Distribution</p>
                            <div className="space-y-2 mb-6">
                              <div className="flex justify-between text-xs font-bold">
                                <span className="text-blue-400">Men: {statsData.demographics.genderAndAge.male}%</span>
                                <span className="text-pink-400">Women: {statsData.demographics.genderAndAge.female}%</span>
                              </div>
                              <div className="w-full bg-slate-800 h-3.5 rounded-xl overflow-hidden flex border border-slate-700/50 p-0.5">
                                <div className="bg-blue-500 h-full rounded-l-lg transition-all" style={{ width: `${statsData.demographics.genderAndAge.male}%` }} />
                                <div className="bg-pink-500 h-full rounded-r-lg transition-all" style={{ width: `${statsData.demographics.genderAndAge.female}%` }} />
                              </div>
                            </div>

                            <div>
                              <p className="text-xs font-bold text-emerald-400 uppercase tracking-wider mb-3">
                                Top Age Group: {statsData.demographics.genderAndAge.topAgeGroup}
                              </p>
                              <div className="space-y-2.5">
                                {statsData.demographics.genderAndAge.distribution.map((d: any, idx: number) => (
                                  <div key={idx} className="flex items-center gap-3 text-xs font-semibold">
                                    <span className="w-14 text-slate-400 text-right">{d.group}</span>
                                    <div className="flex-1 bg-slate-800/80 rounded-full h-2 overflow-hidden">
                                      <div
                                        className={`h-full rounded-full ${idx === 1 ? 'bg-emerald-400' : 'bg-purple-500'}`}
                                        style={{ width: `${Math.min(100, d.percentage * 2)}%` }}
                                      />
                                    </div>
                                    <span className="w-10 text-slate-300">{d.percentage}%</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center justify-center h-full min-h-[200px] text-slate-500 text-sm">
                            <Users className="w-10 h-10 mb-3 opacity-40" />
                            <p>No demographic data available from Facebook.</p>
                          </div>
                        )}

                        <div className="mt-6 pt-4 border-t border-slate-800/60 text-center">
                          <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                            <Shield className="w-3.5 h-3.5 text-emerald-500" />
                            <span>Real-Time Graph API Data Integrity • Connected securely to Meta Business Server</span>
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-24 text-center text-red-400 font-semibold">
                  Failed to load real-time statistics from Facebook servers. Please verify page access token validity.
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-[#070911] border-t border-slate-800/80 flex justify-between items-center text-xs text-slate-400 shrink-0 px-6">
              <span className="font-mono">Last synchronized: {statsData?.timestamp ? new Date(statsData.timestamp).toLocaleTimeString() : 'Just now'}</span>
              <button
                onClick={() => setSelectedStatsPage(null)}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl transition shadow-lg shadow-blue-500/20 cursor-pointer"
              >
                Close Statistics Console
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* LINK SINGLE FACEBOOK PAGE MODAL                                       */}
      {/* ===================================================================== */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 w-full max-w-[480px] max-h-[90vh] overflow-y-auto custom-scrollbar shadow-2xl">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#1877F2]/20 border border-[#1877F2]/30 flex items-center justify-center text-[#1877F2]">
                  <Plus className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white">Link Facebook Page</h2>
                  <p className="text-xs text-slate-400">Manually connect a single page using its token</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="mb-4 bg-red-500/10 border border-red-500/25 text-red-400 p-3 rounded-xl text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleAddPage} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Page Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#1877F2]"
                  placeholder="e.g. My Awesome Page"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Facebook Page ID</label>
                <input
                  type="text"
                  value={pageId}
                  onChange={(e) => setPageId(e.target.value)}
                  required
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[#1877F2]"
                  placeholder="e.g. 1029384756"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Page Access Token</label>
                <input
                  type="text"
                  value={accessToken}
                  onChange={(e) => setAccessToken(e.target.value)}
                  required
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[#1877F2]"
                  placeholder="EAAI... (Long lived page token)"
                />
              </div>

              <div className="flex gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl font-semibold text-xs text-slate-300 bg-slate-800 hover:bg-slate-700 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 px-4 rounded-xl font-bold text-xs text-white bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isSubmitting ? 'Connecting...' : 'Connect Page'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* ADD / EDIT META DEVELOPER APP MODAL                                   */}
      {/* ===================================================================== */}
      {showMetaAppModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-[#0b0f19] border border-indigo-500/35 rounded-3xl w-full max-w-xl overflow-hidden shadow-2xl shadow-indigo-500/10 p-6 md:p-7 my-8">
            <div className="flex justify-between items-start mb-5">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 border border-indigo-500/35 flex items-center justify-center text-indigo-300">
                  <Shield className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold text-white">
                    {editingMetaApp ? `Edit Meta App #${editingMetaApp.slotNumber}` : 'Add New Meta Developer App'}
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Save which Facebook Developer ID this app is built on, its App ID & Secret, and manage connected pages.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMetaAppModal(false)}
                className="text-slate-400 hover:text-white p-2 rounded-xl bg-slate-900 border border-slate-800 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMetaAppModal} className="space-y-4">
              {metaAppFormError && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{metaAppFormError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1.5">
                    App Slot #
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={metaFormSlot}
                    onChange={(e) => setMetaFormSlot(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white text-xs font-bold focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-xs font-semibold text-slate-200 block mb-1.5">
                    Meta App Name / Label <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={metaFormAppName}
                    onChange={(e) => setMetaFormAppName(e.target.value)}
                    placeholder="e.g. Noor (Meta App #1)"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white text-xs font-bold focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-amber-300 mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Built On Facebook Developer ID Name <span className="text-red-400">*</span></span>
                  </span>
                  <span className="text-[11px] text-slate-400 font-normal">Rename anytime</span>
                </label>
                <input
                  type="text"
                  required
                  value={metaFormOwnerIdName}
                  onChange={(e) => setMetaFormOwnerIdName(e.target.value)}
                  placeholder="Enter the Facebook ID name on which this Developer App is created..."
                  className="w-full bg-slate-950 border border-amber-500/40 rounded-xl px-3.5 py-2.5 text-white text-xs font-bold focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1.5">
                    Meta App ID <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={metaFormAppId}
                    onChange={(e) => setMetaFormAppId(e.target.value)}
                    placeholder="e.g. 911473734693149"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white text-xs font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1.5">
                    Meta App Secret {editingMetaApp ? '(Leave blank to keep)' : <span className="text-red-400">*</span>}
                  </label>
                  <input
                    type="password"
                    required={!editingMetaApp}
                    value={metaFormAppSecret}
                    onChange={(e) => setMetaFormAppSecret(e.target.value)}
                    placeholder={editingMetaApp ? editingMetaApp.secretPreview || '••••••••' : 'Paste App Secret'}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white text-xs font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {editingMetaApp && pages.length > 0 && (
                <div className="space-y-2 pt-1">
                  <label className="text-xs font-semibold text-slate-200 block">
                    Connected Pages Assigned to This Meta App ({metaFormPageIds.length} Selected)
                  </label>
                  <div className="max-h-40 overflow-y-auto custom-scrollbar bg-slate-950 border border-slate-800 rounded-xl p-2 space-y-1">
                    {pages.map((pg: any) => {
                      const isChecked = metaFormPageIds.includes(pg.id);
                      return (
                        <label
                          key={pg.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-900 cursor-pointer text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setMetaFormPageIds((prev) => [...prev, pg.id]);
                                } else {
                                  setMetaFormPageIds((prev) => prev.filter((id) => id !== pg.id));
                                }
                              }}
                              className="rounded border-slate-700 text-indigo-600 focus:ring-indigo-500"
                            />
                            <span className="text-white font-medium">{pg.name}</span>
                          </div>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {pg.metaAppName || 'App #1'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="p-3 bg-indigo-500/10 border border-indigo-500/20 rounded-xl text-[11px] text-indigo-300 space-y-1.5">
                <div className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Meta Developer App Setup Reminder</span>
                </div>
                <div>
                  In Meta Developer Dashboard → <strong>Facebook Login → Settings → Valid OAuth Redirect URIs</strong>, ensure this URL is added:
                </div>
                <div className="font-mono text-white bg-slate-950 px-2.5 py-1.5 rounded-lg border border-slate-800 select-all">
                  {typeof window !== 'undefined' ? `${window.location.origin}/dashboard/pages` : 'https://autopost-app-one.vercel.app/dashboard/pages'}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-3">
                {editingMetaApp && metaApps.length > 1 ? (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const token = localStorage.getItem('token');
                        const res = await fetch(`/api/pages/meta-apps/${editingMetaApp.id}`, {
                          method: 'DELETE',
                          headers: { Authorization: `Bearer ${token}` }
                        });
                        const data = await res.json();
                        if (res.ok && data.success) {
                          addToast(data.message, 'info');
                          setShowMetaAppModal(false);
                          fetchMetaApps();
                          fetchPages();
                        } else {
                          setMetaAppFormError(data.message || 'Could not remove Meta App');
                        }
                      } catch (err: any) {
                        setMetaAppFormError(err.message);
                      }
                    }}
                    className="py-2 px-3.5 rounded-xl font-semibold text-red-400 hover:text-red-300 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-xs transition cursor-pointer flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove App</span>
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowMetaAppModal(false)}
                    className="py-2.5 px-4 rounded-xl font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 transition text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingMetaApp}
                    className="py-2.5 px-5 rounded-xl font-bold text-white bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 transition text-xs shadow-lg shadow-indigo-500/20 cursor-pointer disabled:opacity-50"
                  >
                    {isSavingMetaApp ? 'Saving & Verifying...' : 'Save Meta Developer App'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* OAUTH LINKING OVERLAY                                                 */}
      {/* ===================================================================== */}
      {isConnectingOAuth && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-blue-500/40 rounded-3xl p-8 max-w-md w-full text-center space-y-5 shadow-2xl shadow-blue-500/20">
            <div className="w-14 h-14 border-4 border-blue-500/20 border-t-blue-500 rounded-full animate-spin mx-auto" />
            <div>
              <h3 className="text-xl font-bold text-white">Linking with Facebook...</h3>
              <p className="text-xs text-slate-400 mt-1">
                Exchanging official credentials with Meta and linking all your authorized Facebook Pages to AutoPost App.
              </p>
            </div>
            <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-xl text-[11px] text-blue-300">
              This takes about 3 to 5 seconds. Please do not close this window.
            </div>
          </div>
        </div>
      )}

      <ToastContainer toasts={toasts} onClose={removeToast} />

      <ConfirmModal
        isOpen={!!deleteConfirmId}
        title="Disconnect Facebook Page"
        message="Are you sure you want to disconnect and delete this Facebook Page? Associated mappings and history will also be removed."
        onConfirm={() => {
          if (deleteConfirmId) {
            deletePage(deleteConfirmId);
            setDeleteConfirmId(null);
          }
        }}
        onClose={() => setDeleteConfirmId(null)}
      />
    </div>
  );
}
