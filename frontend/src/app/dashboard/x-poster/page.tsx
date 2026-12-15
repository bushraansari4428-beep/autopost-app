'use client';

import { useEffect, useState } from 'react';
import {
  Plus,
  RefreshCw,
  Trash2,
  Power,
  Settings,
  KeyRound,
  Link2,
  ExternalLink,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Image as ImageIcon,
  Video as VideoIcon,
  X,
} from 'lucide-react';
import ToastContainer, { ToastMessage } from '@/components/Toast';
import ConfirmModal from '@/components/ConfirmModal';

interface RouteItem {
  id: string;
  facebookPageId: string;
  isActive: boolean;
  isSeeded: boolean;
  appendHashtags: boolean;
  defaultHashtags: string | null;
  facebookPage: {
    id: string;
    pageId: string;
    name: string;
    status: string;
  };
}

interface AccountItem {
  id: string;
  username: string;
  profileUrl: string;
  isActive: boolean;
  status: string;
  errorMessage: string | null;
  lastCheckedAt: string | null;
  routes: RouteItem[];
}

interface HistoryItem {
  id: string;
  twitterUsername: string;
  fbPageName: string;
  tweetId: string;
  caption: string | null;
  imageCount: number;
  videoUrl?: string | null;
  status: string;
  fbPostId: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export default function XPosterPage() {
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<any>(null);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [pages, setPages] = useState<any[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [stats, setStats] = useState({ accounts: 0, activeRoutes: 0, posted: 0, failed: 0, seeded: 0 });
  const [activeTab, setActiveTab] = useState<'accounts' | 'history'>('accounts');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Busy states
  const [togglingEngine, setTogglingEngine] = useState(false);
  const [checkingAccountId, setCheckingAccountId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  // Modals
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [linkModalAccount, setLinkModalAccount] = useState<AccountItem | null>(null);
  const [editRouteModal, setEditRouteModal] = useState<RouteItem | null>(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showSessionModal, setShowSessionModal] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ type: 'account' | 'route'; id: string; label: string } | null>(null);

  // Form states
  const [newUsername, setNewUsername] = useState('');
  const [newPageId, setNewPageId] = useState('');
  const [newAppendHashtags, setNewAppendHashtags] = useState(false);
  const [newHashtags, setNewHashtags] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [cookieInput, setCookieInput] = useState('');
  const [settingsForm, setSettingsForm] = useState({
    minCycleSec: 600,
    maxCycleSec: 700,
    minAccountGapSec: 600,
    maxAccountGapSec: 700,
    postGapSec: 120,
    ignoreRetweets: true,
    ignoreReplies: true,
    ignoreQuotes: false,
    stripTcoLinks: true,
    requireImages: true,
    includeVideos: true,
    stripVideoMetadata: true,
  });

  const addToast = (message: string, type: 'success' | 'error' | 'info') => {
    const id = Date.now().toString() + Math.random().toString();
    setToasts((prev) => [...prev, { id, message, type }]);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${localStorage.getItem('token')}`,
  });

  const fetchOverview = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/twitter/overview', { headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        setConfig(data.config);
        setAccounts(data.accounts || []);
        setPages(data.pages || []);
        setHistory(data.history || []);
        setStats(data.stats || { accounts: 0, activeRoutes: 0, posted: 0, failed: 0, seeded: 0 });
        if (data.config) {
          setSettingsForm({
            minCycleSec: data.config.minCycleSec ?? 600,
            maxCycleSec: data.config.maxCycleSec ?? 700,
            minAccountGapSec: data.config.minAccountGapSec ?? 600,
            maxAccountGapSec: data.config.maxAccountGapSec ?? 700,
            postGapSec: data.config.postGapSec ?? 120,
            ignoreRetweets: Boolean(data.config.ignoreRetweets),
            ignoreReplies: Boolean(data.config.ignoreReplies),
            ignoreQuotes: Boolean(data.config.ignoreQuotes),
            stripTcoLinks: Boolean(data.config.stripTcoLinks),
            requireImages: Boolean(data.config.requireImages),
            includeVideos: data.config.includeVideos ?? true,
            stripVideoMetadata: data.config.stripVideoMetadata ?? true,
          });
        }
      }
    } catch {
      if (!silent) addToast('Failed to load X AutoPost data', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchOverview();
    const timer = setInterval(() => fetchOverview(true), 20000);
    return () => clearInterval(timer);
  }, []);

  const handleToggleEngine = async () => {
    if (!config) return;
    setTogglingEngine(true);
    try {
      const next = !config.engineRunning;
      const res = await fetch('/api/twitter/settings', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ engineRunning: next }),
      });
      if (res.ok) {
        addToast(next ? '24/7 Engine Started' : '24/7 Engine Paused', 'success');
        await fetchOverview(true);
      } else {
        addToast('Failed to toggle engine', 'error');
      }
    } catch {
      addToast('Network error', 'error');
    } finally {
      setTogglingEngine(false);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch('/api/twitter/accounts', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          username: newUsername,
          facebookPageId: newPageId || undefined,
          appendHashtags: newAppendHashtags,
          defaultHashtags: newHashtags,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        addToast('X account added', 'success');
        setShowAddAccount(false);
        setNewUsername('');
        setNewPageId('');
        setNewAppendHashtags(false);
        setNewHashtags('');
        await fetchOverview(true);
      } else {
        addToast(data.message || 'Failed to add account', 'error');
      }
    } catch {
      addToast('Network error', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLinkPage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkModalAccount || !newPageId) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/twitter/accounts/${linkModalAccount.id}/routes`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          facebookPageId: newPageId,
          appendHashtags: newAppendHashtags,
          defaultHashtags: newHashtags,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        addToast('Facebook page linked', 'success');
        setLinkModalAccount(null);
        setNewPageId('');
        setNewAppendHashtags(false);
        setNewHashtags('');
        await fetchOverview(true);
      } else {
        addToast(data.message || 'Failed to link page', 'error');
      }
    } catch {
      addToast('Network error', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveRouteEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRouteModal) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/twitter/routes/${editRouteModal.id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          appendHashtags: newAppendHashtags,
          defaultHashtags: newHashtags,
        }),
      });
      if (res.ok) {
        addToast('Route updated', 'success');
        setEditRouteModal(null);
        await fetchOverview(true);
      } else {
        addToast('Failed to update route', 'error');
      }
    } catch {
      addToast('Network error', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAccountActive = async (acc: AccountItem) => {
    const res = await fetch(`/api/twitter/accounts/${acc.id}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ isActive: !acc.isActive }),
    });
    if (res.ok) {
      await fetchOverview(true);
    }
  };

  const handleToggleRouteActive = async (route: RouteItem) => {
    const res = await fetch(`/api/twitter/routes/${route.id}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ isActive: !route.isActive }),
    });
    if (res.ok) {
      await fetchOverview(true);
    }
  };

  const handleCheckNow = async (accountId: string) => {
    setCheckingAccountId(accountId);
    try {
      const res = await fetch(`/api/twitter/accounts/${accountId}/check`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        addToast(
          `Checked: ${data.posted || 0} posted, ${data.seeded || 0} seeded`,
          'success',
        );
        await fetchOverview(true);
      } else {
        addToast(data.message || 'Check failed', 'error');
      }
    } catch {
      addToast('Network error', 'error');
    } finally {
      setCheckingAccountId(null);
    }
  };

  const handleRetryPost = async (historyId: string) => {
    setRetryingId(historyId);
    try {
      const res = await fetch(`/api/twitter/history/${historyId}/retry`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        addToast('Post retried successfully', 'success');
        await fetchOverview(true);
      } else {
        addToast(data.message || 'Retry failed', 'error');
      }
    } catch {
      addToast('Network error', 'error');
    } finally {
      setRetryingId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch('/api/twitter/settings', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(settingsForm),
      });
      if (res.ok) {
        addToast('Settings saved', 'success');
        setShowSettingsModal(false);
        await fetchOverview(true);
      } else {
        addToast('Failed to save settings', 'error');
      }
    } catch {
      addToast('Network error', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch('/api/twitter/session', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ cookies: cookieInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        addToast('X session updated', 'success');
        setShowSessionModal(false);
        setCookieInput('');
        await fetchOverview(true);
      } else {
        addToast(data.message || 'Invalid cookies', 'error');
      }
    } catch {
      addToast('Network error', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    const url =
      confirmDelete.type === 'account'
        ? `/api/twitter/accounts/${confirmDelete.id}`
        : `/api/twitter/routes/${confirmDelete.id}`;
    const res = await fetch(url, { method: 'DELETE', headers: authHeaders() });
    if (res.ok) {
      addToast('Deleted', 'success');
      await fetchOverview(true);
    } else {
      addToast('Delete failed', 'error');
    }
    setConfirmDelete(null);
  };

  const workerStateBadge = () => {
    if (!config) return null;
    if (config.workerState === 'running') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-500/15 text-blue-400 border border-blue-500/30">
          <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
          Checking @{config.currentAccount || '...'}
        </span>
      );
    }
    if (config.workerState === 'cooldown') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
          <Clock className="w-3.5 h-3.5" />
          Cooldown {config.cooldownRemainingSec ? `${Math.ceil(config.cooldownRemainingSec / 60)}m` : ''}
        </span>
      );
    }
    if (config.engineRunning) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          24/7 Active
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-800 text-slate-400 border border-slate-700">
        <span className="w-2 h-2 rounded-full bg-slate-500" />
        Paused
      </span>
    );
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 max-w-7xl mx-auto">
      <ToastContainer toasts={toasts} onClose={removeToast} />

      <ConfirmModal
        isOpen={Boolean(confirmDelete)}
        title={confirmDelete?.type === 'account' ? 'Remove X Account' : 'Unlink Page'}
        message={`Remove ${confirmDelete?.label || ''}?`}
        confirmText="Remove"
        onConfirm={handleConfirmDelete}
        onClose={() => setConfirmDelete(null)}
      />

      {/* Minimal Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-white tracking-tight">X AutoPost</h1>
          {workerStateBadge()}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setShowSessionModal(true)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all ${
              config?.sessionValid
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                : 'bg-red-500/10 text-red-400 border-red-500/30 hover:bg-red-500/20'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {config?.sessionValid ? 'X Connected' : 'X Session Needed'}
          </button>

          <button
            onClick={handleToggleEngine}
            disabled={togglingEngine || !config}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold border transition-all ${
              config?.engineRunning
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500 shadow-lg shadow-emerald-600/20'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            {config?.engineRunning ? 'Engine ON' : 'Engine OFF'}
          </button>

          <button
            onClick={() => setShowSettingsModal(true)}
            className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-slate-300 hover:text-white hover:border-slate-700 transition-all"
            title="Settings"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            onClick={() => {
              setNewUsername('');
              setNewPageId(pages[0]?.id || '');
              setNewAppendHashtags(false);
              setNewHashtags('');
              setShowAddAccount(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25 transition-all"
          >
            <Plus className="w-4 h-4" />
            Add X Account
          </button>
        </div>
      </div>

      {/* Compact Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-400 font-medium">X Accounts</div>
          <div className="text-2xl font-bold text-white mt-1">{stats.accounts}</div>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-400 font-medium">Active Routes</div>
          <div className="text-2xl font-bold text-blue-400 mt-1">{stats.activeRoutes}</div>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-400 font-medium">Posted</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1">{stats.posted}</div>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-400 font-medium">Failed</div>
          <div className="text-2xl font-bold text-red-400 mt-1">{stats.failed}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
        <button
          onClick={() => setActiveTab('accounts')}
          className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
            activeTab === 'accounts'
              ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          Accounts & Pages
        </button>
        <button
          onClick={() => setActiveTab('history')}
          className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
            activeTab === 'history'
              ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          History ({history.length})
        </button>
      </div>

      {/* Tab Content */}
      {loading ? (
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-12 text-center text-slate-400 text-sm">
          Loading...
        </div>
      ) : activeTab === 'accounts' ? (
        accounts.length === 0 ? (
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-12 text-center text-slate-400 text-sm">
            No X accounts added yet.
          </div>
        ) : (
          <div className="space-y-4">
            {accounts.map((acc) => (
              <div
                key={acc.id}
                className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-2.5 h-2.5 rounded-full ${
                        !acc.isActive
                          ? 'bg-slate-500'
                          : acc.status === 'ok'
                          ? 'bg-emerald-400'
                          : acc.status === 'error' || acc.status === 'auth_required'
                          ? 'bg-red-400'
                          : 'bg-amber-400'
                      }`}
                    />
                    <a
                      href={acc.profileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-base font-bold text-white hover:text-blue-400 inline-flex items-center gap-1.5"
                    >
                      @{acc.username}
                      <ExternalLink className="w-3.5 h-3.5 opacity-60" />
                    </a>
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                      {acc.status}
                    </span>
                    {acc.lastCheckedAt && (
                      <span className="text-xs text-slate-500">
                        {new Date(acc.lastCheckedAt).toLocaleString()}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleCheckNow(acc.id)}
                      disabled={checkingAccountId === acc.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${checkingAccountId === acc.id ? 'animate-spin' : ''}`}
                      />
                      Check Now
                    </button>

                    <button
                      onClick={() => {
                        setLinkModalAccount(acc);
                        setNewPageId(pages[0]?.id || '');
                        setNewAppendHashtags(false);
                        setNewHashtags('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-600/15 hover:bg-blue-600/25 text-blue-400 border border-blue-500/30"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Link Page
                    </button>

                    <button
                      onClick={() => handleToggleAccountActive(acc)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                        acc.isActive
                          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {acc.isActive ? 'Active' : 'Paused'}
                    </button>

                    <button
                      onClick={() =>
                        setConfirmDelete({ type: 'account', id: acc.id, label: `@${acc.username}` })
                      }
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10"
                      title="Delete"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {acc.errorMessage && (
                  <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
                    {acc.errorMessage}
                  </div>
                )}

                {/* Linked Pages */}
                <div className="space-y-2 pt-1">
                  {acc.routes.length === 0 ? (
                    <div className="text-xs text-slate-500 py-2">No Facebook page linked.</div>
                  ) : (
                    acc.routes.map((route) => (
                      <div
                        key={route.id}
                        className="flex flex-wrap items-center justify-between gap-3 bg-slate-950/60 border border-slate-800/80 rounded-xl px-4 py-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="text-sm font-semibold text-slate-100">
                            {route.facebookPage.name}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {route.facebookPage.pageId}
                          </span>
                          {route.appendHashtags && route.defaultHashtags && (
                            <span className="text-[11px] px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-300 border border-blue-500/20">
                              {route.defaultHashtags}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              setEditRouteModal(route);
                              setNewAppendHashtags(route.appendHashtags);
                              setNewHashtags(route.defaultHashtags || '');
                            }}
                            className="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                          >
                            Hashtags
                          </button>

                          <button
                            onClick={() => handleToggleRouteActive(route)}
                            className={`text-xs px-2.5 py-1 rounded-lg font-semibold border ${
                              route.isActive
                                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                            }`}
                          >
                            {route.isActive ? 'ON' : 'OFF'}
                          </button>

                          <button
                            onClick={() =>
                              setConfirmDelete({
                                type: 'route',
                                id: route.id,
                                label: route.facebookPage.name,
                              })
                            }
                            className="p-1 text-slate-400 hover:text-red-400"
                            title="Unlink"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        /* History Tab */
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/60 text-xs uppercase text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-5 py-3.5">Tweet</th>
                  <th className="px-5 py-3.5">Page</th>
                  <th className="px-5 py-3.5">Caption</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5">Time</th>
                  <th className="px-5 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {history.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                      No posts recorded yet.
                    </td>
                  </tr>
                ) : (
                  history.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-800/30">
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <a
                          href={`https://x.com/${item.twitterUsername}/status/${item.tweetId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-blue-400 hover:underline font-medium inline-flex items-center gap-1"
                        >
                          @{item.twitterUsername}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </td>
                      <td className="px-5 py-3.5 font-medium text-white whitespace-nowrap">
                        {item.fbPageName}
                      </td>
                      <td className="px-5 py-3.5 max-w-md">
                        <div className="flex items-center gap-2">
                          {item.videoUrl && (
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/20 shrink-0">
                              <VideoIcon className="w-3 h-3" />
                              Video
                            </span>
                          )}
                          {item.imageCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">
                              <ImageIcon className="w-3 h-3" />
                              {item.imageCount}
                            </span>
                          )}
                          <span className="text-slate-300 truncate block">
                            {item.caption || '—'}
                          </span>
                        </div>
                        {item.status === 'failed' && item.errorMessage && (
                          <div className="text-xs text-red-400 mt-1 truncate">
                            {item.errorMessage}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            item.status === 'posted'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : item.status === 'failed'
                              ? 'bg-red-500/15 text-red-400'
                              : item.status === 'seeded'
                              ? 'bg-slate-800 text-slate-400'
                              : 'bg-amber-500/15 text-amber-400'
                          }`}
                        >
                          {item.status === 'posted' && <CheckCircle2 className="w-3 h-3" />}
                          {item.status === 'failed' && <AlertTriangle className="w-3 h-3" />}
                          {item.status}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-slate-400 whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        {item.status === 'failed' && (
                          <button
                            onClick={() => handleRetryPost(item.id)}
                            disabled={retryingId === item.id}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 disabled:opacity-50"
                          >
                            <RotateCcw
                              className={`w-3 h-3 ${retryingId === item.id ? 'animate-spin' : ''}`}
                            />
                            Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add X Account Modal */}
      {showAddAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Add X Account</h2>
              <button onClick={() => setShowAddAccount(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddAccount} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">X Username or URL</label>
                <input
                  type="text"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="@username"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Facebook Page</label>
                <select
                  value={newPageId}
                  onChange={(e) => setNewPageId(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Select page (optional)</option>
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              {newPageId && (
                <div className="space-y-2.5">
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAppendHashtags}
                      onChange={(e) => setNewAppendHashtags(e.target.checked)}
                      className="rounded border-slate-600"
                    />
                    Append Hashtags
                  </label>
                  {newAppendHashtags && (
                    <input
                      type="text"
                      value={newHashtags}
                      onChange={(e) => setNewHashtags(e.target.value)}
                      placeholder="#tag1 #tag2"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white"
                    />
                  )}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddAccount(false)}
                  className="px-4 py-2 rounded-xl text-sm bg-slate-800 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Link Page Modal */}
      {linkModalAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Link Page to @{linkModalAccount.username}</h2>
              <button onClick={() => setLinkModalAccount(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleLinkPage} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Facebook Page</label>
                <select
                  required
                  value={newPageId}
                  onChange={(e) => setNewPageId(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white"
                >
                  <option value="">Select page</option>
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newAppendHashtags}
                  onChange={(e) => setNewAppendHashtags(e.target.checked)}
                />
                Append Hashtags
              </label>
              {newAppendHashtags && (
                <input
                  type="text"
                  value={newHashtags}
                  onChange={(e) => setNewHashtags(e.target.value)}
                  placeholder="#tag1 #tag2"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white"
                />
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLinkModalAccount(null)}
                  className="px-4 py-2 rounded-xl text-sm bg-slate-800 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                >
                  {submitting ? 'Linking...' : 'Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Route Hashtags Modal */}
      {editRouteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">{editRouteModal.facebookPage.name}</h2>
              <button onClick={() => setEditRouteModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveRouteEdit} className="space-y-4">
              <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newAppendHashtags}
                  onChange={(e) => setNewAppendHashtags(e.target.checked)}
                />
                Append Hashtags
              </label>
              <input
                type="text"
                value={newHashtags}
                onChange={(e) => setNewHashtags(e.target.value)}
                placeholder="#tag1 #tag2"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditRouteModal(null)}
                  className="px-4 py-2 rounded-xl text-sm bg-slate-800 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* X Session Cookies Modal */}
      {showSessionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">X Session</h2>
              <button onClick={() => setShowSessionModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs text-slate-400">
              Status:{' '}
              <span className={config?.sessionValid ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                {config?.sessionValid ? 'Connected (Active)' : 'Not Connected'}
              </span>
            </div>
            <form onSubmit={handleSaveSession} className="space-y-4">
              <textarea
                rows={4}
                required
                value={cookieInput}
                onChange={(e) => setCookieInput(e.target.value)}
                placeholder="Paste X cookies (JSON or auth_token=...; ct0=...)"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSessionModal(false)}
                  className="px-4 py-2 rounded-xl text-sm bg-slate-800 text-slate-300"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white"
                >
                  {submitting ? 'Saving...' : 'Update Session'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Settings</h2>
              <button onClick={() => setShowSettingsModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Min Cycle (sec)</label>
                  <input
                    type="number"
                    min={30}
                    value={settingsForm.minCycleSec}
                    onChange={(e) => setSettingsForm({ ...settingsForm, minCycleSec: Number(e.target.value) })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Max Cycle (sec)</label>
                  <input
                    type="number"
                    min={30}
                    value={settingsForm.maxCycleSec}
                    onChange={(e) => setSettingsForm({ ...settingsForm, maxCycleSec: Number(e.target.value) })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Min Account Gap (sec)</label>
                  <input
                    type="number"
                    min={30}
                    value={settingsForm.minAccountGapSec}
                    onChange={(e) => setSettingsForm({ ...settingsForm, minAccountGapSec: Number(e.target.value) })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Max Account Gap (sec)</label>
                  <input
                    type="number"
                    min={30}
                    value={settingsForm.maxAccountGapSec}
                    onChange={(e) => setSettingsForm({ ...settingsForm, maxAccountGapSec: Number(e.target.value) })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">Post Sequence Gap (sec)</label>
                  <input
                    type="number"
                    min={10}
                    value={settingsForm.postGapSec}
                    onChange={(e) => setSettingsForm({ ...settingsForm, postGapSec: Number(e.target.value) })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1 text-sm text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsForm.ignoreRetweets}
                    onChange={(e) => setSettingsForm({ ...settingsForm, ignoreRetweets: e.target.checked })}
                  />
                  Ignore Retweets
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsForm.ignoreReplies}
                    onChange={(e) => setSettingsForm({ ...settingsForm, ignoreReplies: e.target.checked })}
                  />
                  Ignore Replies
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsForm.ignoreQuotes}
                    onChange={(e) => setSettingsForm({ ...settingsForm, ignoreQuotes: e.target.checked })}
                  />
                  Ignore Quote Tweets
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsForm.stripTcoLinks}
                    onChange={(e) => setSettingsForm({ ...settingsForm, stripTcoLinks: e.target.checked })}
                  />
                  Strip t.co Links
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsForm.requireImages}
                    onChange={(e) => setSettingsForm({ ...settingsForm, requireImages: e.target.checked })}
                  />
                  Media Only (Skip Text-Only)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsForm.includeVideos}
                    onChange={(e) => setSettingsForm({ ...settingsForm, includeVideos: e.target.checked })}
                  />
                  Include Videos & GIFs
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsForm.stripVideoMetadata}
                    onChange={(e) => setSettingsForm({ ...settingsForm, stripVideoMetadata: e.target.checked })}
                  />
                  Strip Video Metadata
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(false)}
                  className="px-4 py-2 rounded-xl text-sm bg-slate-800 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
