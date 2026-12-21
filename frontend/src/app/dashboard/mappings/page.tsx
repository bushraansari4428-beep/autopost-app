'use client';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { Clock, Image as ImageIcon, RotateCw, UploadCloud } from 'lucide-react';
import ToastContainer, { ToastMessage } from '@/components/Toast';
import ConfirmModal from '@/components/ConfirmModal';

export default function MappingsPage() {
  const [mappings, setMappings] = useState<any[]>([]);
  const [sources, setSources] = useState<any[]>([]);
  const [pages, setPages] = useState<any[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const addToast = (message: string, type: 'success' | 'error' | 'info') => {
    setToasts(prev => {
      // Prevent duplicate toasts with the exact same message appearing concurrently
      if (prev.some(t => t.message === message)) return prev;
      const id = Date.now().toString() + Math.random().toString();
      return [...prev, { id, message, type }];
    });
  };

  const removeToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };
  
  // Form state
  const [sourceId, setSourceId] = useState('');
  const [facebookPageId, setFacebookPageId] = useState('');
  const [videosPerDay, setVideosPerDay] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [togglingImagePageId, setTogglingImagePageId] = useState<string | null>(null);

  const toggleImageCampaign = async (facebookPageId: string, currentActive: boolean, pageName?: string) => {
    const nextActive = !currentActive;
    setTogglingImagePageId(facebookPageId);
    setMappings(prev =>
      prev.map(m =>
        m.facebookPageId === facebookPageId
          ? {
              ...m,
              imageCampaign: {
                ...(m.imageCampaign || { postsPerDay: 6, intervalMinutes: 120, startTimePkt: '09:00', postedToday: 0 }),
                isActive: nextActive,
              },
            }
          : m
      )
    );
    try {
      const res = await fetch(`/api/image-poster/campaigns/${facebookPageId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ isActive: nextActive })
      });
      if (res.ok) {
        addToast(
          `Image AutoPost turned ${nextActive ? 'ON' : 'OFF'}${pageName ? ` for ${pageName}` : ''}`,
          'success'
        );
      } else {
        setMappings(prev =>
          prev.map(m =>
            m.facebookPageId === facebookPageId && m.imageCampaign
              ? { ...m, imageCampaign: { ...m.imageCampaign, isActive: currentActive } }
              : m
          )
        );
        addToast('Failed to toggle Image AutoPost', 'error');
      }
    } catch {
      setMappings(prev =>
        prev.map(m =>
          m.facebookPageId === facebookPageId && m.imageCampaign
            ? { ...m, imageCampaign: { ...m.imageCampaign, isActive: currentActive } }
            : m
        )
      );
      addToast('Failed to toggle Image AutoPost', 'error');
    } finally {
      setTogglingImagePageId(null);
    }
  };

  const toggleMappingStatus = async (id: string, currentStatus?: string) => {
    const newStatus = currentStatus === 'PAUSED' ? 'ACTIVE' : 'PAUSED';
    setUpdatingStatusId(id);
    
    // Optimistic update
    setMappings(prev => prev.map(m => m.id === id ? { ...m, status: newStatus } : m));

    try {
      const res = await fetch(`/api/mappings/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (res.ok) {
        addToast(
          newStatus === 'ACTIVE' 
            ? 'Mapping turned ON' 
            : 'Mapping turned OFF', 
          'success'
        );
      } else {
        // Revert on error
        setMappings(prev => prev.map(m => m.id === id ? { ...m, status: currentStatus } : m));
        addToast('Failed to update mapping status', 'error');
      }
    } catch (err) {
      setMappings(prev => prev.map(m => m.id === id ? { ...m, status: currentStatus } : m));
      addToast('Failed to update mapping status', 'error');
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const fetchMappings = async () => {
    try {
      const res = await fetch('/api/mappings', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await res.json();
      setMappings(data);
    } catch (error) {
      console.error('Failed to fetch mappings:', error);
    } finally {
      setLoading(false);
    }
  };

  const testMapping = async (id: string) => {
    setTestingId(id);
    try {
      const res = await fetch(`/api/mappings/${id}/test`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await res.json();
      if (res.ok && data.success) {
        addToast(data.message, 'success');
      } else {
        addToast('Test failed: ' + (data.message || 'Unknown error'), 'error');
      }
    } catch (error) {
      console.error('Failed to test mapping:', error);
      addToast('Error triggering test.', 'error');
    } finally {
      setTestingId(null);
    }
  };
  
  const fetchOptions = async () => {
    try {
      const token = localStorage.getItem('token');
      const [resSources, resPages] = await Promise.all([
        fetch('/api/sources', { headers: { 'Authorization': `Bearer ${token}` } }),
        fetch('/api/pages', { headers: { 'Authorization': `Bearer ${token}` } })
      ]);
      if (resSources.ok) setSources(await resSources.json());
      if (resPages.ok) setPages(await resPages.json());
    } catch (err) {
      console.error('Failed to fetch options', err);
    }
  };

  useEffect(() => {
    fetchMappings();
    fetchOptions();
  }, []);

  const deleteMapping = async (id: string) => {
    const token = localStorage.getItem('token');
    await fetch(`/api/mappings/${id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    fetchMappings();
  };

  const updateScheduleTime = async (id: string, time: string) => {
    setMappings(prev => prev.map(m => m.id === id ? { ...m, scheduledTime: time } : m));
    try {
      const token = localStorage.getItem('token');
      await fetch(`/api/mappings/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ scheduledTime: time || null })
      });
    } catch (err) {
      console.error('Failed to update scheduled time', err);
    }
  };

  const updateVideosPerDay = async (id: string, count: number) => {
    setMappings(prev => prev.map(m => m.id === id ? { ...m, videosPerDay: count } : m));
    try {
      const token = localStorage.getItem('token');
      await fetch(`/api/mappings/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ videosPerDay: count })
      });
    } catch (err) {
      console.error('Failed to update videos per day', err);
    }
  };

  const savingHashtagsRef = useRef<{ [id: string]: boolean }>({});
  const lastSavedHashtagRef = useRef<{ [id: string]: string }>({});

  const updateCustomHashtags = async (id: string, hashtags: string) => {
    const trimmed = hashtags.trim();
    if (savingHashtagsRef.current[id]) return;
    if (lastSavedHashtagRef.current[id] === trimmed) return;

    savingHashtagsRef.current[id] = true;
    setMappings(prev => prev.map(m => m.id === id ? { ...m, customHashtags: trimmed || null } : m));
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/mappings/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ customHashtags: trimmed || null })
      });
      if (res.ok) {
        lastSavedHashtagRef.current[id] = trimmed;
        addToast('Custom hashtags saved for this page!', 'success');
      } else {
        addToast('Failed to save custom hashtags', 'error');
      }
    } catch (err) {
      console.error('Failed to update custom hashtags', err);
      addToast('Failed to save custom hashtags', 'error');
    } finally {
      savingHashtagsRef.current[id] = false;
    }
  };

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceId || !facebookPageId) return;
    
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch('/api/mappings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ sourceId, facebookPageId, videosPerDay })
      });
      if (res.ok) {
        setShowModal(false);
        setSourceId('');
        setFacebookPageId('');
        fetchMappings();
        fetchOptions();
        addToast('Mapping created successfully!', 'success');
      } else {
        const data = await res.json().catch(() => null);
        setErrorMsg(data?.message || data?.error || 'Failed to create mapping. Please try again.');
      }
    } catch (err: any) {
      console.error('Failed to add mapping', err);
      setErrorMsg('Network error: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex justify-between items-center mb-8">
        <div>
          <h1 className="text-3xl font-extrabold text-white tracking-tight">Source Mappings</h1>
          <p className="text-gray-400 mt-1">Configure which videos go to which Facebook Pages.</p>
        </div>
        <button 
          onClick={() => {
            setErrorMsg('');
            fetchMappings();
            fetchOptions();
            setShowModal(true);
          }}
          className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white font-semibold shadow-lg shadow-purple-500/25 transition-all transform hover:scale-105 active:scale-95"
        >
          + Create Mapping
        </button>
      </div>

      <div className="bg-gray-900/40 backdrop-blur-xl border border-gray-800 rounded-3xl overflow-hidden shadow-2xl p-6">
        {loading ? (
          <div className="text-center text-gray-500 py-8">Loading mappings...</div>
        ) : mappings.length === 0 ? (
          <div className="text-center text-gray-500 py-12">
            <p className="text-lg mb-2">No mappings configured.</p>
            <p className="text-sm">Click "Create Mapping" to link a Source to a Facebook Page.</p>
          </div>
        ) : (
          mappings.map(mapping => (
            <div key={mapping.id} className="p-5 bg-gray-800/40 border border-gray-700/50 rounded-2xl hover:bg-gray-800/60 hover:border-gray-600/70 transition-all mb-4 last:mb-0 shadow-lg shadow-black/20 flex flex-col gap-4">
              
              {/* Tier 1: Header (Source -> Destination & Actions) */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
                {/* Route Pipeline */}
                <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1 overflow-hidden">
                  <div className="min-w-0 flex-1 max-w-[44%]">
                    <span className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Source</span>
                    <span
                      className={`font-bold text-white truncate block leading-tight ${(mapping.source?.name || '').length > 26 ? 'text-xs' : 'text-sm'}`}
                      title={mapping.source?.name}
                    >
                      {mapping.source?.name || 'Unknown'}
                    </span>
                    <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-md border mt-1 uppercase tracking-wide ${
                      mapping.source?.platform === 'MEGA_CLOUD'
                        ? 'text-blue-400 bg-blue-500/10 border-blue-500/20'
                        : 'text-slate-400 bg-slate-800/90 border-slate-700/60'
                    }`}>
                      {mapping.source?.platform === 'MEGA_CLOUD' ? 'CLOUD QUEUE' : mapping.source?.platform}
                    </span>
                  </div>
                  
                  <div className="w-8 h-8 rounded-full bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400 shrink-0">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
                  </div>
                  
                  <div className="min-w-0 flex-1 max-w-[44%]">
                    <span className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Destination</span>
                    <span
                      className={`font-bold text-[#1877F2] truncate block leading-tight ${(mapping.facebookPage?.name || '').length > 22 ? 'text-xs' : 'text-sm'}`}
                      title={mapping.facebookPage?.name}
                    >
                      {mapping.facebookPage?.name || 'Unknown'}
                    </span>
                    <span className="inline-block text-[10px] font-medium text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-md border border-blue-500/20 mt-1">Facebook Page</span>
                  </div>
                </div>

                {/* Status & Actions */}
                <div className="flex items-center gap-2.5 shrink-0 self-start lg:self-center">
                  {/* Interactive ON / OFF Status Toggle */}
                  <button
                    type="button"
                    onClick={() => toggleMappingStatus(mapping.id, mapping.status || 'ACTIVE')}
                    disabled={updatingStatusId === mapping.id}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all shadow-sm cursor-pointer select-none ${
                      mapping.status === 'PAUSED'
                        ? 'bg-slate-800/90 hover:bg-slate-750 text-slate-400 hover:text-slate-200 border-slate-700 hover:border-slate-600'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 hover:text-emerald-300 border-emerald-500/30 hover:border-emerald-500/50 shadow-emerald-500/10'
                    }`}
                    title={mapping.status === 'PAUSED' ? 'Click to Turn ON' : 'Click to Turn OFF'}
                  >
                    <div className={`w-2 h-2 rounded-full transition-all ${
                      mapping.status === 'PAUSED' 
                        ? 'bg-slate-500' 
                        : 'bg-emerald-400 animate-pulse shadow-sm shadow-emerald-400/50'
                    }`}></div>
                    <span>{mapping.status === 'PAUSED' ? 'OFF' : 'ON'}</span>
                  </button>
                  
                  <button 
                    onClick={() => testMapping(mapping.id)} 
                    disabled={testingId === mapping.id}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 bg-blue-600/15 hover:bg-blue-600/25 text-blue-400 hover:text-blue-300 border border-blue-500/30 rounded-xl text-xs font-semibold transition-all shadow-sm shadow-blue-500/5 disabled:opacity-50 cursor-pointer"
                  >
                    {testingId === mapping.id ? (
                      <>
                        <RotateCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Testing...</span>
                      </>
                    ) : (
                      <span>Test</span>
                    )}
                  </button>
                  
                  <button 
                    onClick={() => setDeleteConfirmId(mapping.id)} 
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 bg-rose-600/15 hover:bg-rose-600/25 text-rose-400 hover:text-rose-300 border border-rose-500/30 rounded-xl text-xs font-semibold transition-all shadow-sm shadow-rose-500/5 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>

              {/* Tier 2: Schedule & Videos/Slot Toolbar */}
              <div className="bg-slate-900/70 border border-slate-700/60 rounded-xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-inner">
                {/* Schedule Timers (Inline sequence) */}
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mr-1">
                    <Clock className="w-3.5 h-3.5 text-blue-400" />
                    <span>Schedule (PKT):</span>
                  </span>
                  
                  {(mapping.scheduledTime && mapping.scheduledTime !== '00:00' ? mapping.scheduledTime.split(',') : [] as string[]).map((t: string, idx: number) => (
                    <div key={idx} className="flex items-center gap-1.5 bg-slate-800/90 border border-slate-700/80 hover:border-slate-600 rounded-lg px-2.5 py-1 shadow-sm">
                      <input 
                        type="time"
                        value={t.trim()}
                        onChange={(e) => {
                          if (e.target.value) {
                            const times = mapping.scheduledTime.split(',');
                            times[idx] = e.target.value;
                            updateScheduleTime(mapping.id, times.join(','));
                          }
                        }}
                        className="bg-transparent text-xs font-semibold text-slate-100 focus:outline-none cursor-pointer"
                      />
                      <button 
                        onClick={() => {
                          const times = mapping.scheduledTime.split(',').filter((_: any, i: number) => i !== idx);
                          updateScheduleTime(mapping.id, times.length > 0 ? times.join(',') : '00:00');
                        }}
                        className="text-slate-400 hover:text-rose-400 p-0.5 rounded transition-colors cursor-pointer"
                        title="Remove this slot"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                      </button>
                    </div>
                  ))}
                  
                  <button 
                    onClick={() => {
                      const times = mapping.scheduledTime && mapping.scheduledTime !== '00:00' ? mapping.scheduledTime.split(',') : [];
                      times.push('12:00');
                      updateScheduleTime(mapping.id, times.join(','));
                    }}
                    className="flex items-center gap-1 bg-slate-800 hover:bg-slate-750 border border-slate-700 hover:border-slate-600 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white transition cursor-pointer shadow-sm" 
                    title="Add another time"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
                    <span>Add</span>
                  </button>
                </div>

                {/* Videos / Slot Quota (Cleanly integrated on the right) */}
                <div className="flex items-center gap-2 shrink-0 border-t md:border-t-0 md:border-l border-slate-700/60 pt-2.5 md:pt-0 md:pl-4">
                  <span className="text-xs font-semibold text-purple-300 whitespace-nowrap">Videos / Slot:</span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={mapping.videosPerDay || 1}
                    onChange={(e) => updateVideosPerDay(mapping.id, parseInt(e.target.value) || 1)}
                    className="bg-slate-950 border border-purple-500/40 focus:border-purple-400 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none w-14 text-center font-bold shadow-sm"
                  />
                </div>
              </div>

              {/* Bottom Strip: Custom Hashtags per Page */}
              <div className="border-t border-gray-700/50 mt-4 pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 shrink-0">
                  <span className="w-5 h-5 rounded-md bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-300 font-bold text-xs">
                    #
                  </span>
                  <span>Custom Hashtags:</span>
                </div>
                <div className="flex items-center gap-2 flex-1 max-w-xl">
                  <input 
                    type="text"
                    defaultValue={mapping.customHashtags || ''}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    onBlur={(e) => {
                      const val = (e.target as HTMLInputElement).value.trim();
                      if (val !== (mapping.customHashtags || '').trim()) {
                        updateCustomHashtags(mapping.id, val);
                      }
                    }}
                    placeholder="e.g. #animals #nature #viral #wildlife #fyp"
                    className="bg-gray-950/80 border border-gray-700/70 focus:border-purple-500 text-xs text-purple-200 placeholder-gray-600 rounded-xl px-3 py-2 w-full focus:outline-none transition-colors font-medium tracking-wide"
                  />
                  <button 
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      const input = (e.currentTarget.previousElementSibling as HTMLInputElement);
                      if (input) updateCustomHashtags(mapping.id, input.value.trim());
                    }}
                    className="px-3.5 py-2 bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 hover:text-white border border-purple-500/30 rounded-xl text-xs font-semibold transition-all shrink-0 cursor-pointer shadow-sm shadow-purple-500/10"
                  >
                    Save
                  </button>
                </div>
              </div>

              {/* Tier 4: Dual Image Injection Strip */}
              <div className="border-t border-gray-700/50 pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center flex-wrap gap-2.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
                    <ImageIcon className="w-4 h-4 text-sky-400" />
                    <span>Image Injection (Same Page):</span>
                  </span>
                  <button
                    type="button"
                    disabled={togglingImagePageId === mapping.facebookPageId}
                    onClick={() =>
                      toggleImageCampaign(
                        mapping.facebookPageId,
                        Boolean(mapping.imageCampaign?.isActive),
                        mapping.facebookPage?.name
                      )
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                      mapping.imageCampaign?.isActive
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                        : 'bg-slate-800/90 text-slate-400 border-slate-700 hover:text-slate-200'
                    }`}
                    title="Toggle Image AutoPost ON/OFF on this page"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        mapping.imageCampaign?.isActive ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                      }`}
                    />
                    <span>Images: {mapping.imageCampaign?.isActive ? 'ON' : 'OFF'}</span>
                  </button>
                  <span className="text-[11px] text-slate-400">
                    <strong className="text-slate-200">{mapping.imageCounts?.pending ?? 0}</strong> queued
                    {' • '}
                    <strong className="text-slate-200">{mapping.imageCampaign?.postsPerDay ?? 6}</strong>/day
                    {(mapping.imageCounts?.posted ?? 0) > 0 && (
                      <> • <span className="text-indigo-300">{mapping.imageCounts.posted} posted</span></>
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    href={`/dashboard/image-poster?pageId=${mapping.facebookPageId}`}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition"
                  >
                    Manage Queue
                  </Link>
                  <Link
                    href={`/dashboard/image-poster?pageId=${mapping.facebookPageId}&upload=1`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 hover:text-white border border-sky-500/30 text-xs font-semibold transition shadow-sm shadow-sky-500/10"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>Inject Images</span>
                  </Link>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-gray-900 border border-gray-800 rounded-3xl p-6 w-full max-w-md shadow-2xl">
            <h2 className="text-2xl font-bold text-white mb-6">Create New Route</h2>
            {errorMsg && (
              <div className="mb-4 bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-xl text-sm">
                {errorMsg}
              </div>
            )}
            <form onSubmit={handleAddMapping} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-400 mb-1">Select Source</label>
                <select 
                  value={sourceId} 
                  onChange={(e) => setSourceId(e.target.value)} 
                  required 
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-purple-500"
                >
                  <option value="" disabled>Select a source...</option>
                  {sources.map(s => {
                    const isAlreadyMapped = mappings.some(m => m.sourceId === s.id);
                    return (
                      <option key={s.id} value={s.id} disabled={isAlreadyMapped}>
                        {s.name} ({s.platform === 'MEGA_CLOUD' ? 'Cloud Queue' : s.platform}) {isAlreadyMapped ? '— (Already Mapped)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-400 mb-1">Select Destination Facebook Page</label>
                <select 
                  value={facebookPageId} 
                  onChange={(e) => setFacebookPageId(e.target.value)} 
                  required 
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-purple-500"
                >
                  <option value="" disabled>Select a page...</option>
                  {pages.map(p => {
                    const existingMap = mappings.find(m => m.facebookPageId === p.id);
                    const defaultCloudTimes = new Set(['12:00', '00:00', '04:30, 19:00', '04:30,19:00']);
                    const hasCustomSchedule = Boolean(
                      existingMap?.scheduledTime && !defaultCloudTimes.has(existingMap.scheduledTime.trim()),
                    );
                    const isEmptyCloudPlaceholder =
                      existingMap?.source?.platform === 'MEGA_CLOUD' &&
                      (existingMap?.source?._count?.videos ?? 0) === 0 &&
                      !existingMap?.lastScheduledRun &&
                      !existingMap?.customHashtags &&
                      !hasCustomSchedule;
                    const isBusy = Boolean(existingMap) && !isEmptyCloudPlaceholder;
                    
                    let statusLabel = '— (Available)';
                    if (isBusy && existingMap) {
                      const platform = existingMap.source?.platform === 'MEGA_CLOUD' ? 'Cloud Queue' : existingMap.source?.platform;
                      statusLabel = `— (Connected: ${platform} - ${existingMap.source?.name || ''})`;
                    }

                    return (
                      <option key={p.id} value={p.id} disabled={isBusy}>
                        {p.name} {statusLabel}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="flex justify-end gap-3 mt-6">
                <button 
                  type="button" 
                  onClick={() => setShowModal(false)} 
                  className="flex-1 py-3 px-4 rounded-xl font-semibold text-gray-400 bg-gray-800 hover:bg-gray-700 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="submit" 
                  disabled={isSubmitting || !sourceId || !facebookPageId}
                  className="flex-1 py-3 px-4 rounded-xl font-semibold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50 transition-colors"
                >
                  {isSubmitting ? 'Creating...' : 'Create Mapping'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <ConfirmModal
        isOpen={!!deleteConfirmId}
        title="Remove Mapping"
        message="Are you sure you want to remove this mapping connection?"
        onConfirm={() => {
          if (deleteConfirmId) {
            deleteMapping(deleteConfirmId);
            addToast('Mapping removed successfully', 'info');
            setDeleteConfirmId(null);
          }
        }}
        onClose={() => setDeleteConfirmId(null)}
      />
    </div>
  );
}
