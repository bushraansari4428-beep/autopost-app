'use client';

import { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  Video,
  X,
  AlertTriangle,
} from 'lucide-react';
import ToastContainer, { ToastMessage } from '@/components/Toast';
import ConfirmModal from '@/components/ConfirmModal';
import {
  buildAdaptiveBatches,
  computeDailySlots,
  extractHashtags,
  format12hPartsTo24h,
  formatClock24To12,
  generateDefaultCustomSlots,
  isSupportedImageFilename,
  PairedPreviewItem,
  parse24hTo12hParts,
  parseCaptionText,
  pairImagesWithCaptions,
} from './parser';

const DIRECT_BACKEND_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'https://autopost-app-1.onrender.com'
).replace(/\/+$/, '');

function getUploadUrl(pageId: string): string {
  if (typeof window !== 'undefined' && window.location.hostname === 'localhost') {
    return `/api/image-poster/campaigns/${pageId}/upload-batch`;
  }
  return `${DIRECT_BACKEND_URL}/image-poster/campaigns/${pageId}/upload-batch`;
}

interface PageSummary {
  page: {
    id: string;
    pageId: string;
    name: string;
    status: string;
    tokenExpiry: string | null;
  };
  videoMapping?: {
    id: string;
    status: string;
    platform: string | null;
    sourceName: string | null;
    sourceUrl: string | null;
    scheduledTime: string | null;
    videosPerDay: number;
  } | null;
  campaign: {
    id: string;
    isActive: boolean;
    postsPerDay: number;
    intervalMinutes: number;
    startTimePkt: string;
    customSlotsPkt?: string | null;
    customHashtags: string | null;
    stripMetadata: boolean;
    isAiGenerated?: boolean;
    postedToday: number;
    lastPostedAt: string | null;
    nextRunAt: string | null;
    lastError: string | null;
  } | null;
  counts: {
    pending: number;
    processing: number;
    posted: number;
    failed: number;
    estimatedDaysLeft: number;
  };
}

interface QueueItem {
  id: string;
  sequenceNo: number;
  originalFilename: string;
  caption: string;
  status: 'PENDING' | 'PROCESSING' | 'POSTED' | 'FAILED';
  facebookPostId: string | null;
  errorMessage: string | null;
  postedAt: string | null;
  discardedFromCloud: boolean;
  fileSizeBytes: number;
  createdAt: string;
}

const GAP_PRESETS = [
  { label: '10 min', value: 10 },
  { label: '15 min', value: 15 },
  { label: '20 min', value: 20 },
  { label: '30 min', value: 30 },
  { label: '45 min', value: 45 },
  { label: '1 hour', value: 60 },
  { label: '1 hr 20 min (80m)', value: 80 },
  { label: '1.5 hours', value: 90 },
  { label: '1 hr 40 min (100m)', value: 100 },
  { label: '2 hours', value: 120 },
  { label: '3 hours', value: 180 },
  { label: '4 hours', value: 240 },
];

const EXTERNAL_VIDEO_PLATFORMS = new Set([
  'TIKTOK',
  'YOUTUBE',
  'INSTAGRAM',
  'XIAOHONGSHU',
  'KUAISHOU',
  'DRIVE',
  'LOCAL_FOLDER',
]);

function formatPlatformLabel(platform?: string | null): string {
  if (!platform) return '';
  if (platform === 'MEGA_CLOUD') return 'CLOUD';
  if (platform === 'LOCAL_FOLDER') return 'LOCAL';
  return platform;
}

function getPlatformBadgeClass(platform?: string | null): string {
  switch (platform) {
    case 'TIKTOK':
      return 'bg-pink-500/15 text-pink-300 border-pink-500/30';
    case 'YOUTUBE':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    case 'INSTAGRAM':
      return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30';
    case 'MEGA_CLOUD':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    default:
      return 'bg-purple-500/15 text-purple-300 border-purple-500/30';
  }
}

export default function ImageAutoPostPage() {
  const [loading, setLoading] = useState(true);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [selectedPageId, setSelectedPageId] = useState<string>('');
  const [pageFilter, setPageFilter] = useState<'ALL' | 'VIDEO_MAPPED' | 'TIKTOK' | 'ACTIVE_IMAGES'>('ALL');
  const [pageSearch, setPageSearch] = useState('');
  const [stats, setStats] = useState({
    connectedPages: 0,
    activeCampaigns: 0,
    videoMappedPages: 0,
    totalPending: 0,
    totalPosted: 0,
    totalFailed: 0,
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Settings form for selected page
  const [postsPerDay, setPostsPerDay] = useState(6);
  const [intervalMinutes, setIntervalMinutes] = useState(120);
  const [startTimePkt, setStartTimePkt] = useState('09:00');
  const [scheduleMode, setScheduleMode] = useState<'INTERVAL' | 'CUSTOM'>('INTERVAL');
  const [customSlots, setCustomSlots] = useState<string[]>(['09:00', '21:00']);
  const [customHashtags, setCustomHashtags] = useState('');
  const [stripMetadata, setStripMetadata] = useState(true);
  const [isAiGenerated, setIsAiGenerated] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [togglingActive, setTogglingActive] = useState(false);
  const [postingNext, setPostingNext] = useState(false);

  // Queue & history state
  const [activeTab, setActiveTab] = useState<'PENDING' | 'HISTORY'>('PENDING');
  const [items, setItems] = useState<QueueItem[]>([]);
  const [itemsTotal, setItemsTotal] = useState(0);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingCaption, setEditingCaption] = useState('');
  const [confirmClearModal, setConfirmClearModal] = useState(false);
  const [syncingCsvCaptions, setSyncingCsvCaptions] = useState(false);

  // MEGA Storage Meter & Cleanup
  const [megaStorage, setMegaStorage] = useState<{
    spaceUsedBytes: number;
    spaceTotalBytes: number;
    spaceFreeBytes: number;
    imageQueueFiles: number;
    imageQueueBytes: number;
    videoFiles: number;
    videoBytes: number;
    trashItems: number;
    trashBytes: number;
  } | null>(null);
  const [cleaningMega, setCleaningMega] = useState(false);
  const [confirmMegaCleanModal, setConfirmMegaCleanModal] = useState(false);
  const [backfillingAi, setBackfillingAi] = useState(false);
  const [confirmBackfillModal, setConfirmBackfillModal] = useState(false);

  // 1-Month / Custom Image Bulk Uploader Modal
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [rawImageFiles, setRawImageFiles] = useState<File[]>([]);
  const [extractingZip, setExtractingZip] = useState(false);
  const [captionText, setCaptionText] = useState('');
  const [captionFileName, setCaptionFileName] = useState('');
  const [inlineCaptions, setInlineCaptions] = useState<Record<string, string>>({});
  const [reverseSort, setReverseSort] = useState(false);
  const [autoActivateOnUpload, setAutoActivateOnUpload] = useState(true);
  const [postFirstImmediately, setPostFirstImmediately] = useState(false);
  const [uploadingPack, setUploadingPack] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0, batch: 0, totalBatches: 0 });

  const addToast = (message: string, type: 'success' | 'error' | 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, message, type }]);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const authHeaders = (json = true): Record<string, string> => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${localStorage.getItem('token')}`,
    };
    if (json) headers['Content-Type'] = 'application/json';
    return headers;
  };

  const selectedSummary = useMemo(
    () => pages.find((p) => p.page.id === selectedPageId) || pages[0] || null,
    [pages, selectedPageId],
  );

  const filteredPages = useMemo(() => {
    const q = pageSearch.trim().toLowerCase();
    return pages.filter((entry) => {
      const platform = entry.videoMapping?.platform || '';
      if (pageFilter === 'VIDEO_MAPPED' && !EXTERNAL_VIDEO_PLATFORMS.has(platform)) return false;
      if (pageFilter === 'TIKTOK' && platform !== 'TIKTOK') return false;
      if (pageFilter === 'ACTIVE_IMAGES' && !entry.campaign?.isActive) return false;
      if (q) {
        const nameMatch = entry.page.name.toLowerCase().includes(q);
        const sourceMatch = (entry.videoMapping?.sourceName || '').toLowerCase().includes(q);
        const platMatch = platform.toLowerCase().includes(q);
        if (!nameMatch && !sourceMatch && !platMatch) return false;
      }
      return true;
    });
  }, [pages, pageFilter, pageSearch]);

  const fetchOverview = async (silent = false, preferredPageId?: string | null) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/image-poster/overview', { headers: authHeaders() });
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      const loadedPages: PageSummary[] = data.pages || [];
      setPages(loadedPages);
      setStats(
        data.stats || {
          connectedPages: 0,
          activeCampaigns: 0,
          videoMappedPages: 0,
          totalPending: 0,
          totalPosted: 0,
          totalFailed: 0,
        },
      );
      if (loadedPages.length > 0) {
        setSelectedPageId((prev) => {
          if (preferredPageId && loadedPages.some((p) => p.page.id === preferredPageId)) {
            return preferredPageId;
          }
          return prev && loadedPages.some((p) => p.page.id === prev) ? prev : loadedPages[0].page.id;
        });
      }
    } catch {
      if (!silent) addToast('Failed to load Image AutoPost overview.', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const fetchItems = async (pageId: string, status: 'PENDING' | 'HISTORY', silent = false) => {
    if (!pageId) return;
    if (!silent) setItemsLoading(true);
    try {
      const res = await fetch(
        `/api/image-poster/campaigns/${pageId}/items?status=${status}&limit=150`,
        { headers: authHeaders() },
      );
      if (res.ok) {
        const data = await res.json();
        setItems(data.items || []);
        setItemsTotal(data.total || 0);
      }
    } catch {
      if (!silent) addToast('Failed to load queue items.', 'error');
    } finally {
      if (!silent) setItemsLoading(false);
    }
  };

  const fetchMegaStorage = async () => {
    try {
      const res = await fetch('/api/image-poster/mega-storage', { headers: authHeaders() });
      if (res.ok) {
        setMegaStorage(await res.json());
      }
    } catch {}
  };

  const handleCleanupMega = async () => {
    setConfirmMegaCleanModal(false);
    setCleaningMega(true);
    try {
      const res = await fetch('/api/image-poster/mega-cleanup', {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Cleanup failed');
      const freedGb = (Number(data.freedBytes || 0) / 1024 ** 3).toFixed(2);
      addToast(
        `Freed ${freedGb} GB on MEGA (${data.deletedVideoFiles} video(s) + ${data.deletedTrashItems} trash item(s) removed). Image AutoPost files kept safe.`,
        'success',
      );
      await fetchMegaStorage();
    } catch (err: any) {
      addToast(err.message || 'MEGA cleanup failed.', 'error');
    } finally {
      setCleaningMega(false);
    }
  };

  const handleBackfillAiLabels = async () => {
    setConfirmBackfillModal(false);
    setBackfillingAi(true);
    try {
      const res = await fetch('/api/image-poster/backfill-ai-labels', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          daysBack: 14,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Backfill failed');
      addToast(
        data.total === 0
          ? 'No past posted items found in the last 14 days for AI-enabled campaigns.'
          : `AI label applied to ${data.succeeded} of ${data.total} past posts across your AI pages.`,
        data.succeeded > 0 || data.total === 0 ? 'success' : 'error',
      );
    } catch (err: any) {
      addToast(err.message || 'Failed to apply AI labels to past posts.', 'error');
    } finally {
      setBackfillingAi(false);
    }
  };

  useEffect(() => {
    let urlPageId: string | null = null;
    let shouldOpenUpload = false;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      urlPageId = params.get('pageId');
      shouldOpenUpload = params.get('upload') === '1';
      if (urlPageId || shouldOpenUpload) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
    fetchOverview(false, urlPageId).then(() => {
      if (shouldOpenUpload) {
        setAutoActivateOnUpload(true);
        setShowUploadModal(true);
      }
    });
    fetchMegaStorage();
    const timer = setInterval(() => fetchOverview(true), 25000);
    return () => clearInterval(timer);
  }, []);

  // Sync settings form when switching selected page
  useEffect(() => {
    if (!selectedSummary) return;
    const c = selectedSummary.campaign;
    const pCount = c?.postsPerDay ?? 6;
    const iMins = c?.intervalMinutes ?? 120;
    const sTime = c?.startTimePkt ?? '09:00';
    const existingSlots = (c?.customSlotsPkt || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setPostsPerDay(existingSlots.length > 0 ? existingSlots.length : pCount);
    setIntervalMinutes(iMins);
    setStartTimePkt(sTime);
    if (existingSlots.length > 0) {
      setScheduleMode('CUSTOM');
      setCustomSlots(existingSlots);
    } else {
      setScheduleMode('INTERVAL');
      setCustomSlots(generateDefaultCustomSlots(sTime, Math.min(24, pCount), iMins));
    }
    setCustomHashtags(c?.customHashtags ?? '');
    setStripMetadata(c?.stripMetadata ?? true);
    setIsAiGenerated(c?.isAiGenerated ?? true);
    fetchItems(selectedSummary.page.id, activeTab);
  }, [selectedSummary?.page.id, activeTab]);

  // Keep schedule preview live
  const dailySlots = useMemo(() => {
    if (scheduleMode === 'CUSTOM') {
      return [...new Set(customSlots.filter(Boolean))]
        .sort()
        .map((s) => formatClock24To12(s));
    }
    return computeDailySlots(startTimePkt, postsPerDay, intervalMinutes);
  }, [scheduleMode, customSlots, startTimePkt, postsPerDay, intervalMinutes]);

  const handleSwitchScheduleMode = (nextMode: 'INTERVAL' | 'CUSTOM') => {
    setScheduleMode(nextMode);
    if (nextMode === 'CUSTOM') {
      const targetCount = Math.min(24, Math.max(1, postsPerDay));
      setCustomSlots((prev) => {
        if (prev.length === targetCount) return prev;
        return generateDefaultCustomSlots(startTimePkt, targetCount, intervalMinutes);
      });
      setPostsPerDay(targetCount);
    }
  };

  const handlePostsPerDayChange = (rawVal: number) => {
    const val = Math.min(scheduleMode === 'CUSTOM' ? 24 : 100, Math.max(1, rawVal || 1));
    setPostsPerDay(val);
    if (scheduleMode === 'CUSTOM') {
      setCustomSlots((prev) => {
        if (val <= prev.length) return prev.slice(0, val);
        const next = [...prev];
        while (next.length < val) {
          const last = next[next.length - 1] || startTimePkt || '09:00';
          const [hh, mm] = last.split(':').map(Number);
          const nextTotal = ((hh || 0) * 60 + (mm || 0) + 120) % (24 * 60);
          const cand = `${String(Math.floor(nextTotal / 60)).padStart(2, '0')}:${String(nextTotal % 60).padStart(2, '0')}`;
          next.push(next.includes(cand) ? `${String((Math.floor(nextTotal / 60) + 1) % 24).padStart(2, '0')}:${String(nextTotal % 60).padStart(2, '0')}` : cand);
        }
        return next;
      });
    }
  };

  const handleUpdateCustomSlot = (index: number, value: string) => {
    if (!value) return;
    setCustomSlots((prev) => prev.map((s, idx) => (idx === index ? value : s)));
  };

  const handleAddCustomSlot = () => {
    if (customSlots.length >= 24) return;
    const last = customSlots[customSlots.length - 1] || startTimePkt || '09:00';
    const [hh, mm] = last.split(':').map(Number);
    let nextMins = ((hh || 0) * 60 + (mm || 0) + 120) % (24 * 60);
    let cand = `${String(Math.floor(nextMins / 60)).padStart(2, '0')}:${String(nextMins % 60).padStart(2, '0')}`;
    let guard = 0;
    while (customSlots.includes(cand) && guard < 24) {
      nextMins = (nextMins + 60) % (24 * 60);
      cand = `${String(Math.floor(nextMins / 60)).padStart(2, '0')}:${String(nextMins % 60).padStart(2, '0')}`;
      guard++;
    }
    const updated = [...customSlots, cand];
    setCustomSlots(updated);
    setPostsPerDay(updated.length);
  };

  const handleRemoveCustomSlot = (index: number) => {
    if (customSlots.length <= 1) return;
    const updated = customSlots.filter((_, idx) => idx !== index);
    setCustomSlots(updated);
    setPostsPerDay(updated.length);
  };

  // Parsed pairing preview inside Upload Modal
  const parsedCaptions = useMemo(
    () => parseCaptionText(captionText, captionFileName),
    [captionText, captionFileName],
  );

  const pairedPreview: PairedPreviewItem[] = useMemo(() => {
    const base = pairImagesWithCaptions(rawImageFiles, parsedCaptions, reverseSort);
    return base.map((item) => {
      const key = `${item.file.name}:${item.file.size}`;
      const override = inlineCaptions[key];
      if (override !== undefined) {
        return { ...item, caption: override };
      }
      return item;
    });
  }, [rawImageFiles, parsedCaptions, reverseSort, inlineCaptions]);

  const openUploadModalForSelected = () => {
    setAutoActivateOnUpload(!(selectedSummary?.campaign?.isActive ?? false));
    setPostFirstImmediately(false);
    setShowUploadModal(true);
  };

  const handleSaveSchedule = async () => {
    if (!selectedSummary) return;
    setSavingSettings(true);
    try {
      const res = await fetch(`/api/image-poster/campaigns/${selectedSummary.page.id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          postsPerDay: scheduleMode === 'CUSTOM' ? customSlots.length : postsPerDay,
          intervalMinutes,
          startTimePkt,
          customSlotsPkt: scheduleMode === 'CUSTOM' ? customSlots.join(',') : null,
          customHashtags,
          stripMetadata,
          isAiGenerated,
        }),
      });
      if (!res.ok) throw new Error('Save failed');
      addToast(`Schedule saved for ${selectedSummary.page.name}.`, 'success');
      await fetchOverview(true);
    } catch {
      addToast('Failed to save campaign schedule.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleActive = async () => {
    if (!selectedSummary) return;
    setTogglingActive(true);
    const nextState = !(selectedSummary.campaign?.isActive ?? false);
    try {
      const res = await fetch(`/api/image-poster/campaigns/${selectedSummary.page.id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          isActive: nextState,
          postsPerDay: scheduleMode === 'CUSTOM' ? customSlots.length : postsPerDay,
          intervalMinutes,
          startTimePkt,
          customSlotsPkt: scheduleMode === 'CUSTOM' ? customSlots.join(',') : null,
          customHashtags,
          stripMetadata,
          isAiGenerated,
        }),
      });
      if (!res.ok) throw new Error('Toggle failed');
      addToast(
        `${selectedSummary.page.name} automation turned ${nextState ? 'ON' : 'OFF'}.`,
        'success',
      );
      await fetchOverview(true);
    } catch {
      addToast('Could not toggle page automation.', 'error');
    } finally {
      setTogglingActive(false);
    }
  };

  const handlePostNextNow = async () => {
    if (!selectedSummary) return;
    setPostingNext(true);
    try {
      const res = await fetch(`/api/image-poster/campaigns/${selectedSummary.page.id}/post-next`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Publish failed');
      addToast(
        `Posted #${data.sequenceNo} (${data.originalFilename}) & discarded from cloud!`,
        'success',
      );
      await Promise.all([fetchOverview(true), fetchItems(selectedSummary.page.id, activeTab, true)]);
    } catch (err: any) {
      addToast(err.message || 'Failed to publish next queued image.', 'error');
      await Promise.all([fetchOverview(true), fetchItems(selectedSummary.page.id, activeTab, true)]);
    } finally {
      setPostingNext(false);
    }
  };

  const handleImagesOrZipPicked = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setExtractingZip(true);
    try {
      const collected: File[] = [];
      const files = Array.from(fileList);

      for (const f of files) {
        if (f.name.toLowerCase().endsWith('.zip')) {
          const zip = await JSZip.loadAsync(f);
          const entries = Object.values(zip.files).filter(
            (entry) => !entry.dir && isSupportedImageFilename(entry.name),
          );
          for (const entry of entries) {
            const blob = await entry.async('blob');
            const cleanName = entry.name.split('/').pop() || entry.name;
            const ext = cleanName.split('.').pop()?.toLowerCase() || 'jpg';
            const mime =
              ext === 'png'
                ? 'image/png'
                : ext === 'webp'
                  ? 'image/webp'
                  : ext === 'gif'
                    ? 'image/gif'
                    : 'image/jpeg';
            collected.push(new File([blob], cleanName, { type: mime }));
          }
        } else if (isSupportedImageFilename(f.name)) {
          collected.push(f);
        }
      }

      if (collected.length === 0) {
        addToast('No valid images (.jpg, .png, .webp) found in selection.', 'error');
        return;
      }

      setRawImageFiles((prev) => {
        const seen = new Set(prev.map((p) => `${p.name}:${p.size}`));
        const uniqueNew = collected.filter((c) => !seen.has(`${c.name}:${c.size}`));
        return [...prev, ...uniqueNew];
      });
      addToast(`Loaded ${collected.length} image(s) ready for sequential pairing.`, 'info');
    } catch {
      addToast('Failed to read selected images or ZIP archive.', 'error');
    } finally {
      setExtractingZip(false);
    }
  };

  const handleCaptionFilePicked = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    const text = await file.text();
    setCaptionFileName(file.name);
    setCaptionText(text);
  };

  const handleStartBatchUpload = async () => {
    if (!selectedSummary || pairedPreview.length === 0) return;
    setUploadingPack(true);
    const batches = buildAdaptiveBatches(pairedPreview, 4, 10 * 1024 * 1024);
    const totalBatches = batches.length;
    const uploadEndpoint = getUploadUrl(selectedSummary.page.id);
    let totalUploaded = 0;
    let totalDupImg = 0;
    let totalDupCap = 0;
    let totalFailed = 0;
    let processedCount = 0;

    setUploadProgress({ done: 0, total: pairedPreview.length, batch: 0, totalBatches });

    const sendBatch = async (chunk: PairedPreviewItem[]) => {
      const formData = new FormData();
      const meta = chunk.map((item) => ({
        originalFilename: item.filename,
        caption: item.caption,
        sequenceNo: item.sequenceIndex,
      }));
      for (const item of chunk) {
        formData.append('files', item.file, item.filename);
      }
      formData.append('items', JSON.stringify(meta));

      return fetch(uploadEndpoint, {
        method: 'POST',
        headers: authHeaders(false),
        body: formData,
      });
    };

    try {
      for (let b = 0; b < totalBatches; b++) {
        const chunk = batches[b];
        let res: Response | null = null;
        let data: any = null;

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            res = await sendBatch(chunk);
            data = await res.json().catch(() => null);
            if (res.ok) break;
          } catch {
            res = null;
          }
        }

        if (!res || !res.ok) {
          totalFailed += chunk.length;
        } else {
          totalUploaded += data?.uploaded || 0;
          totalDupImg += data?.skippedDuplicateImage || 0;
          totalDupCap += data?.skippedDuplicateCaption || 0;
          totalFailed += data?.failed || 0;
        }

        processedCount += chunk.length;
        setUploadProgress({
          done: processedCount,
          total: pairedPreview.length,
          batch: b + 1,
          totalBatches,
        });
      }

      if (totalUploaded > 0 && autoActivateOnUpload && !selectedSummary.campaign?.isActive) {
        await fetch(`/api/image-poster/campaigns/${selectedSummary.page.id}`, {
          method: 'PUT',
          headers: authHeaders(),
          body: JSON.stringify({
            isActive: true,
            postsPerDay,
            intervalMinutes,
            startTimePkt,
            customHashtags,
            stripMetadata,
          }),
        }).catch(() => {});
      }

      let immediateNotice = '';
      if (totalUploaded > 0 && postFirstImmediately) {
        try {
          const postRes = await fetch(
            `/api/image-poster/campaigns/${selectedSummary.page.id}/post-next`,
            { method: 'POST', headers: authHeaders() },
          );
          if (postRes.ok) {
            immediateNotice = ' • #1 posted immediately!';
          }
        } catch {}
      }

      const dupCount = totalDupImg + totalDupCap;
      addToast(
        `Queued ${totalUploaded} image(s) for ${selectedSummary.page.name}` +
          (dupCount > 0 ? ` • Skipped ${dupCount} repeat(s)` : '') +
          (totalFailed > 0 ? ` • ${totalFailed} failed` : '') +
          immediateNotice,
        totalUploaded > 0 ? 'success' : 'info',
      );

      setShowUploadModal(false);
      setRawImageFiles([]);
      setCaptionText('');
      setCaptionFileName('');
      setInlineCaptions({});
      await Promise.all([fetchOverview(true), fetchItems(selectedSummary.page.id, 'PENDING', true)]);
      setActiveTab('PENDING');
    } catch {
      addToast('Bulk upload interrupted. Already uploaded batches remain saved.', 'error');
    } finally {
      setUploadingPack(false);
    }
  };

  const handleMoveItem = async (itemId: string, direction: 'up' | 'down') => {
    if (!selectedSummary) return;
    const res = await fetch(`/api/image-poster/items/${itemId}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ direction }),
    });
    if (res.ok) {
      await fetchItems(selectedSummary.page.id, activeTab, true);
    }
  };

  const handleSaveItemCaption = async (itemId: string) => {
    if (!selectedSummary) return;
    const res = await fetch(`/api/image-poster/items/${itemId}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ caption: editingCaption }),
    });
    const data = await res.json();
    if (!res.ok) {
      addToast(data.message || 'Caption update failed.', 'error');
      return;
    }
    setEditingItemId(null);
    addToast('Caption updated.', 'success');
    await fetchItems(selectedSummary.page.id, activeTab, true);
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!selectedSummary) return;
    const res = await fetch(`/api/image-poster/items/${itemId}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (res.ok) {
      addToast('Removed item from queue & cloud.', 'info');
      await Promise.all([fetchOverview(true), fetchItems(selectedSummary.page.id, activeTab, true)]);
    }
  };

  const handleRetryItem = async (itemId: string) => {
    if (!selectedSummary) return;
    const res = await fetch(`/api/image-poster/items/${itemId}/retry`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.ok) {
      addToast('Moved back to PENDING queue for next slot.', 'success');
      await Promise.all([fetchOverview(true), fetchItems(selectedSummary.page.id, activeTab, true)]);
    }
  };

  const handleSyncCsvCaptions = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file || !selectedSummary) return;
    setSyncingCsvCaptions(true);
    try {
      const text = await file.text();
      const parsed = parseCaptionText(text, file.name);
      if (parsed.entries.length === 0) {
        addToast('No valid captions/hashtags found in the selected file.', 'error');
        return;
      }

      const payload = {
        mode: parsed.mode,
        entries: parsed.entries.map((e, idx) => ({
          filename: e.filename,
          caption: e.caption,
          sequenceNo: idx + 1,
        })),
      };

      const res = await fetch(
        `/api/image-poster/campaigns/${selectedSummary.page.id}/sync-captions`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Sync failed');

      addToast(
        `Updated ${data.updated} of ${data.totalPending} queued post(s) with CSV captions & hashtags (no images re-uploaded)!`,
        data.updated > 0 ? 'success' : 'info',
      );
      await fetchItems(selectedSummary.page.id, activeTab, true);
    } catch (err: any) {
      addToast(err.message || 'Failed to sync CSV captions.', 'error');
    } finally {
      setSyncingCsvCaptions(false);
    }
  };

  const handleClearQueue = async () => {
    if (!selectedSummary) return;
    setConfirmClearModal(false);
    const res = await fetch(`/api/image-poster/campaigns/${selectedSummary.page.id}/pending`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (res.ok) {
      const data = await res.json();
      addToast(`Cleared ${data.deletedCount || 0} pending item(s). Posted hashes remain protected.`, 'info');
      await Promise.all([fetchOverview(true), fetchItems(selectedSummary.page.id, activeTab, true)]);
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.originalFilename.toLowerCase().includes(q) ||
        i.caption.toLowerCase().includes(q) ||
        String(i.sequenceNo).includes(q),
    );
  }, [items, searchQuery]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <ToastContainer toasts={toasts} onClose={removeToast} />

      <ConfirmModal
        isOpen={confirmClearModal}
        title="Clear Pending Queue"
        message={`Delete all pending/failed images from ${selectedSummary?.page.name || 'this page'}? Already-posted history and anti-repeat hashes are kept permanently.`}
        confirmText="Clear Queue"
        isDanger
        onConfirm={handleClearQueue}
        onClose={() => setConfirmClearModal(false)}
      />

      <ConfirmModal
        isOpen={confirmMegaCleanModal}
        title="Free MEGA Video & Trash Space"
        message="This permanently deletes all old Cloud Videos and empties MEGA Rubbish Bin. Your Image AutoPost queued images & captions remain 100% safe."
        confirmText="Clean Video Space"
        isDanger
        onConfirm={handleCleanupMega}
        onClose={() => setConfirmMegaCleanModal(false)}
      />

      <ConfirmModal
        isOpen={confirmBackfillModal}
        title="Label Past Posts as AI"
        message="Apply Meta's AI-generated ('AI info') self-disclosure label to all published posts from the last 14 days across your AI-enabled pages?"
        confirmText="Label Past Posts"
        isDanger={false}
        onConfirm={handleBackfillAiLabels}
        onClose={() => setConfirmBackfillModal(false)}
      />

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
            <ImageIcon className="w-6 h-6 text-blue-400" />
            Image AutoPost
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Inject custom images or sequential packs onto any page — including active TikTok, YouTube &amp; Instagram video-mapped pages.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setConfirmBackfillModal(true)}
            disabled={backfillingAi}
            className="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 border border-amber-500/30 text-xs font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-2 transition"
          >
            {backfillingAi ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            Label Past Posts as AI
          </button>
          <button
            onClick={() => fetchOverview()}
            className="px-3.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-800 border border-white/10 text-xs font-semibold uppercase tracking-wider text-slate-200 flex items-center gap-2 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          {selectedSummary && (
            <button
              onClick={openUploadModalForSelected}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold uppercase tracking-wider text-white flex items-center gap-2 shadow-lg shadow-blue-500/20 transition"
            >
              <Plus className="w-4 h-4" />
              Inject Images / Pack
            </button>
          )}
        </div>
      </div>

      {/* 4 Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[#111622] border border-white/10 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">CONNECTED PAGES</p>
          <p className="text-2xl font-bold text-white mt-1">{stats.connectedPages}</p>
        </div>
        <div className="rounded-2xl bg-[#111622] border border-white/10 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">ACTIVE SCHEDULES</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1">{stats.activeCampaigns}</p>
        </div>
        <div className="rounded-2xl bg-[#111622] border border-white/10 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">PENDING IN QUEUE</p>
          <p className="text-2xl font-bold text-blue-400 mt-1">{stats.totalPending}</p>
        </div>
        <div className="rounded-2xl bg-[#111622] border border-white/10 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">POSTED &amp; DISCARDED</p>
          <p className="text-2xl font-bold text-indigo-400 mt-1">{stats.totalPosted}</p>
        </div>
      </div>

      {/* MEGA Cloud Storage Strip */}
      {megaStorage && (
        <div className="rounded-2xl bg-[#111622] border border-white/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400 shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-semibold text-white">
                  MEGA Storage: {(megaStorage.spaceUsedBytes / 1024 ** 3).toFixed(2)} GB /{' '}
                  {(megaStorage.spaceTotalBytes / 1024 ** 3).toFixed(0)} GB used
                </span>
                <span className="text-emerald-400 font-semibold">
                  {(megaStorage.spaceFreeBytes / 1024 ** 3).toFixed(2)} GB free
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Protected Image AutoPost: {megaStorage.imageQueueFiles} files (
                {(megaStorage.imageQueueBytes / 1024 ** 2).toFixed(0)} MB) • Legacy videos:{' '}
                {megaStorage.videoFiles} • Rubbish Bin: {megaStorage.trashItems} items
              </p>
            </div>
          </div>

          <button
            onClick={() => setConfirmMegaCleanModal(true)}
            disabled={cleaningMega || (megaStorage.videoFiles === 0 && megaStorage.trashItems === 0)}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 shrink-0 transition"
          >
            {cleaningMega ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5 text-rose-400" />}
            Free Video &amp; Trash Space
          </button>
        </div>
      )}

      {pages.length === 0 ? (
        <div className="rounded-2xl bg-[#111622] border border-white/10 p-10 text-center">
          <p className="text-slate-300 font-medium">No Facebook Pages connected yet.</p>
          <p className="text-sm text-slate-500 mt-1">
            Connect your Facebook Pages first under the Facebook Pages tab, then configure their 1-month image queue here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Panel: Connected Pages Selector */}
          <div className="lg:col-span-4 rounded-2xl bg-[#111622] border border-white/10 overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Connected Pages ({filteredPages.length}/{pages.length})
                </span>
                <span className="text-[11px] text-slate-500">Select page</span>
              </div>

              {/* Filter Tabs */}
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: 'ALL', label: 'All' },
                    { key: 'VIDEO_MAPPED', label: `Video Mapped (${stats.videoMappedPages || 0})` },
                    { key: 'TIKTOK', label: 'TikTok' },
                    { key: 'ACTIVE_IMAGES', label: 'Images ON' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setPageFilter(tab.key)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wide transition cursor-pointer ${
                      pageFilter === tab.key
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-800/80 text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Search Input */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pageSearch}
                  onChange={(e) => setPageSearch(e.target.value)}
                  placeholder="Search page or TikTok/YT source..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0d1117] border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
            <div className="divide-y divide-white/5 max-h-[620px] overflow-y-auto">
              {filteredPages.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-500">
                  No pages match this filter.
                </div>
              ) : (
                filteredPages.map((entry) => {
                  const isSelected = selectedSummary?.page.id === entry.page.id;
                  const isOn = entry.campaign?.isActive ?? false;
                  const plat = entry.videoMapping?.platform;
                  return (
                    <button
                      key={entry.page.id}
                      onClick={() => setSelectedPageId(entry.page.id)}
                      className={`w-full text-left px-4 py-3.5 transition flex items-center justify-between gap-3 ${
                        isSelected
                          ? 'bg-blue-500/15 border-l-2 border-l-blue-500'
                          : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isOn ? 'bg-emerald-400' : 'bg-slate-600'
                            }`}
                          />
                          <p className="text-sm font-semibold text-white truncate">
                            {entry.page.name}
                          </p>
                          {plat && (
                            <span
                              className={`shrink-0 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border ${getPlatformBadgeClass(plat)}`}
                              title={entry.videoMapping?.sourceName || plat}
                            >
                              {formatPlatformLabel(plat)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 mt-1 text-[11px] text-slate-400">
                          <span>{entry.counts.pending} queued</span>
                          {entry.counts.estimatedDaysLeft > 0 && (
                            <span className="text-blue-400 font-medium">
                              ~{entry.counts.estimatedDaysLeft}d supply
                            </span>
                          )}
                          <span>
                            Today {entry.campaign?.postedToday ?? 0}/{entry.campaign?.postsPerDay ?? 6}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                          isOn
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400 border border-white/10'
                        }`}
                      >
                        {isOn ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Panel: Selected Page Controls + Queue */}
          {selectedSummary && (
            <div className="lg:col-span-8 space-y-5">
              {/* Page Control & Schedule Card */}
              <div className="rounded-2xl bg-[#111622] border border-white/10 p-5 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-lg font-bold text-white truncate">
                        {selectedSummary.page.name}
                      </h2>
                      <button
                        onClick={handleToggleActive}
                        disabled={togglingActive}
                        className={`shrink-0 px-2.5 py-1 rounded-lg text-xs font-bold uppercase flex items-center gap-1.5 transition border ${
                          selectedSummary.campaign?.isActive
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/25'
                            : 'bg-slate-800 text-slate-400 border-white/10 hover:text-white'
                        }`}
                      >
                        {selectedSummary.campaign?.isActive ? (
                          <>
                            <Play className="w-3 h-3 fill-current" /> ON
                          </>
                        ) : (
                          <>
                            <Pause className="w-3 h-3" /> OFF
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Posted today: <span className="text-white font-semibold">{selectedSummary.campaign?.postedToday ?? 0}/{postsPerDay}</span>
                      {' • '}
                      Pending: <span className="text-blue-400 font-semibold">{selectedSummary.counts.pending}</span>
                      {selectedSummary.campaign?.nextRunAt && selectedSummary.campaign.isActive && (
                        <>
                          {' • '}Next slot:{' '}
                          <span className="text-emerald-400 font-medium">
                            {new Date(selectedSummary.campaign.nextRunAt).toLocaleString()}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={handlePostNextNow}
                      disabled={postingNext || selectedSummary.counts.pending === 0}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 transition"
                    >
                      {postingNext ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      Post Next Now
                    </button>
                    <button
                      onClick={openUploadModalForSelected}
                      className="px-3.5 py-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-xs font-semibold text-blue-300 flex items-center gap-1.5 transition"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      Inject Images
                    </button>
                  </div>
                </div>

                {selectedSummary.videoMapping && (
                  <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/25 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Video className="w-4 h-4 text-indigo-400 shrink-0" />
                      <span className="text-slate-200">
                        Dual AutoPost active with{' '}
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border mx-1 ${getPlatformBadgeClass(selectedSummary.videoMapping.platform)}`}>
                          {formatPlatformLabel(selectedSummary.videoMapping.platform)}
                        </span>
                        <strong className="text-white">{selectedSummary.videoMapping.sourceName}</strong>
                        {' '}({selectedSummary.videoMapping.status === 'PAUSED' ? 'Video PAUSED' : 'Video ON'}
                        {selectedSummary.videoMapping.scheduledTime ? ` @ ${selectedSummary.videoMapping.scheduledTime} PKT` : ''})
                      </span>
                    </div>
                    <span className="text-[11px] text-indigo-300 font-medium">
                      Videos &amp; Images post independently
                    </span>
                  </div>
                )}

                {selectedSummary.campaign?.lastError && (
                  <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs text-rose-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                    <span>Last error: {selectedSummary.campaign.lastError}</span>
                  </div>
                )}

                {/* Schedule Mode Switch + Grid */}
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Posting Schedule Mode
                    </span>
                    <div className="inline-flex rounded-xl bg-[#0d1117] border border-white/10 p-1">
                      <button
                        type="button"
                        onClick={() => handleSwitchScheduleMode('INTERVAL')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          scheduleMode === 'INTERVAL'
                            ? 'bg-blue-600 text-white shadow'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Equal Gap (Auto)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSwitchScheduleMode('CUSTOM')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          scheduleMode === 'CUSTOM'
                            ? 'bg-indigo-600 text-white shadow'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Custom Times (Exact Slots)
                      </button>
                    </div>
                  </div>

                  {scheduleMode === 'INTERVAL' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Posts Per Day
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={postsPerDay}
                          onChange={(e) => handlePostsPerDayChange(Number(e.target.value))}
                          className="w-full px-3 py-2 rounded-xl bg-[#0d1117] border border-white/10 text-sm text-white focus:outline-none focus:border-blue-500"
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                          1-month target: ~{postsPerDay * 30} images
                        </p>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Timing Gap
                        </label>
                        <div className="flex gap-2">
                          <select
                            value={GAP_PRESETS.some((p) => p.value === intervalMinutes) ? intervalMinutes : 'custom'}
                            onChange={(e) => {
                              if (e.target.value !== 'custom') setIntervalMinutes(Number(e.target.value));
                            }}
                            className="flex-1 px-3 py-2 rounded-xl bg-[#0d1117] border border-white/10 text-sm text-white focus:outline-none focus:border-blue-500"
                          >
                            {GAP_PRESETS.map((p) => (
                              <option key={p.value} value={p.value}>
                                {p.label}
                              </option>
                            ))}
                            <option value="custom">Custom (min)</option>
                          </select>
                          {!GAP_PRESETS.some((p) => p.value === intervalMinutes) && (
                            <input
                              type="number"
                              min={5}
                              max={1440}
                              value={intervalMinutes}
                              onChange={(e) => setIntervalMinutes(Math.max(5, Number(e.target.value) || 30))}
                              className="w-20 px-2.5 py-2 rounded-xl bg-[#0d1117] border border-white/10 text-sm text-white focus:outline-none focus:border-blue-500"
                            />
                          )}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Daily Start Time (PKT)
                        </label>
                        <input
                          type="time"
                          value={startTimePkt}
                          onChange={(e) => setStartTimePkt(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[#0d1117] border border-white/10 text-sm text-white focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3 rounded-xl bg-[#0d1117] border border-indigo-500/25 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Posts Per Day:
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={24}
                            value={customSlots.length}
                            onChange={(e) => handlePostsPerDayChange(Number(e.target.value))}
                            className="w-20 px-2.5 py-1.5 rounded-lg bg-[#111622] border border-white/10 text-xs font-bold text-white focus:outline-none focus:border-indigo-500"
                          />
                          <span className="text-[11px] text-slate-500">
                            (~{customSlots.length * 30} images / month)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={handleAddCustomSlot}
                          disabled={customSlots.length >= 24}
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 disabled:opacity-40 border border-indigo-500/30 text-[11px] font-semibold text-indigo-300 flex items-center gap-1 transition cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Time Slot
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {customSlots.map((slot, idx) => {
                          const parts = parse24hTo12hParts(slot);
                          return (
                            <div
                              key={idx}
                              className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#111622] border border-white/10"
                            >
                              <span className="text-[11px] font-mono font-bold text-indigo-400 shrink-0 mr-0.5">
                                #{idx + 1}
                              </span>
                              <select
                                value={parts.hour12}
                                onChange={(e) =>
                                  handleUpdateCustomSlot(
                                    idx,
                                    format12hPartsTo24h(e.target.value, parts.minute, parts.period),
                                  )
                                }
                                className="bg-[#0d1117] border border-white/10 rounded-lg px-1.5 py-1 text-xs font-semibold text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
                              >
                                {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((h) => (
                                  <option key={h} value={h}>
                                    {h}
                                  </option>
                                ))}
                              </select>
                              <span className="text-slate-500 font-bold text-xs">:</span>
                              <select
                                value={parts.minute}
                                onChange={(e) =>
                                  handleUpdateCustomSlot(
                                    idx,
                                    format12hPartsTo24h(parts.hour12, e.target.value, parts.period),
                                  )
                                }
                                className="bg-[#0d1117] border border-white/10 rounded-lg px-1.5 py-1 text-xs font-semibold text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
                              >
                                {Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0')).map((m) => (
                                  <option key={m} value={m}>
                                    {m}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={parts.period}
                                onChange={(e) =>
                                  handleUpdateCustomSlot(
                                    idx,
                                    format12hPartsTo24h(
                                      parts.hour12,
                                      parts.minute,
                                      e.target.value as 'AM' | 'PM',
                                    ),
                                  )
                                }
                                className="bg-[#0d1117] border border-white/10 rounded-lg px-1.5 py-1 text-xs font-bold text-indigo-300 focus:outline-none focus:border-indigo-500 cursor-pointer"
                              >
                                <option value="AM">AM</option>
                                <option value="PM">PM</option>
                              </select>
                              {customSlots.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveCustomSlot(idx)}
                                  title="Remove slot"
                                  className="ml-auto p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Each post publishes daily at its exact PKT time above (independent of Video schedule). Click <strong className="text-slate-200">Save Schedule</strong> to apply.
                      </p>
                    </div>
                  )}
                </div>

                {/* Hashtags + Strip Metadata + Save */}
                <div className="flex flex-col sm:flex-row sm:items-end gap-4">
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      Optional Extra Permanent Hashtags <span className="text-slate-500 normal-case font-normal">(CSV hashtags are always kept)</span>
                    </label>
                    <input
                      type="text"
                      value={customHashtags}
                      onChange={(e) => setCustomHashtags(e.target.value)}
                      placeholder="#viral #memes #trending"
                      className="w-full px-3 py-2 rounded-xl bg-[#0d1117] border border-white/10 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <label className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-[#0d1117] border border-white/10 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={stripMetadata}
                      onChange={(e) => setStripMetadata(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-0"
                    />
                    <span className="text-xs font-medium text-slate-300">Strip EXIF/Metadata</span>
                  </label>

                  <button
                    onClick={handleSaveSchedule}
                    disabled={savingSettings}
                    className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold uppercase tracking-wider text-white flex items-center justify-center gap-1.5 transition shrink-0"
                  >
                    {savingSettings ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    Save Schedule
                  </button>
                </div>

                {/* Meta AI Self-Disclosure Toggle */}
                <div className="rounded-xl bg-[#0d1117] border border-white/10 px-4 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-xs font-semibold text-white">
                        Auto-Apply Meta AI Label (<code className="text-amber-300">AI info</code>)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Automatically marks published photos as AI-generated on Facebook to prevent &lsquo;Unlabeled realistic AI content&rsquo; reach restrictions.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isAiGenerated}
                    onClick={() => setIsAiGenerated((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                      isAiGenerated ? 'bg-emerald-500' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                        isAiGenerated ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Daily PKT Timeline Preview */}
                <div className="rounded-xl bg-[#0d1117] border border-white/5 px-3.5 py-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-blue-400" />
                    {scheduleMode === 'CUSTOM'
                      ? `Custom Exact PKT Slots (${dailySlots.length} daily)`
                      : `Daily PKT 24h Cycle Preview (${dailySlots.length}/${postsPerDay} slots fit in 24h window)`}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {dailySlots.map((slot, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-md bg-slate-800/90 border border-white/10 text-[11px] font-medium text-slate-200"
                      >
                        #{i + 1} {slot}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Queue & History Section */}
              <div className="rounded-2xl bg-[#111622] border border-white/10 overflow-hidden">
                <div className="px-4 py-3 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setActiveTab('PENDING')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        activeTab === 'PENDING'
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-800/60 text-slate-400 hover:text-white'
                      }`}
                    >
                      Sequential Queue ({selectedSummary.counts.pending})
                    </button>
                    <button
                      onClick={() => setActiveTab('HISTORY')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        activeTab === 'HISTORY'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-800/60 text-slate-400 hover:text-white'
                      }`}
                    >
                      Posted &amp; Discarded ({selectedSummary.counts.posted + selectedSummary.counts.failed})
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search caption or file..."
                        className="pl-8 pr-3 py-1.5 rounded-lg bg-[#0d1117] border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 w-44"
                      />
                    </div>
                    {activeTab === 'PENDING' && selectedSummary.counts.pending > 0 && (
                      <>
                        <label
                          title="Update pending captions & hashtags from a .csv/.txt file without re-uploading images"
                          className={`cursor-pointer px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-xs font-semibold text-emerald-300 flex items-center gap-1.5 transition ${
                            syncingCsvCaptions ? 'opacity-50 pointer-events-none' : ''
                          }`}
                        >
                          {syncingCsvCaptions ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FileText className="w-3.5 h-3.5" />
                          )}
                          Sync CSV Hashtags
                          <input
                            type="file"
                            accept=".csv,.txt,text/csv,text/plain,application/vnd.ms-excel"
                            onChange={(e) => {
                              handleSyncCsvCaptions(e.target.files);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                        <button
                          onClick={() => setConfirmClearModal(true)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-xs font-semibold text-rose-400 transition"
                        >
                          Clear Queue
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {itemsLoading ? (
                  <div className="py-12 flex justify-center">
                    <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
                  </div>
                ) : filteredItems.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-500">
                    {activeTab === 'PENDING'
                      ? 'No pending images queued. Click "Inject Images" to load custom images or a full pack.'
                      : 'No posted or failed items recorded for this page yet.'}
                  </div>
                ) : (
                  <div className="divide-y divide-white/5 max-h-[520px] overflow-y-auto">
                    {filteredItems.map((item, idx) => (
                      <div
                        key={item.id}
                        className="px-4 py-3 flex items-start justify-between gap-4 hover:bg-white/[0.02]"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center flex-wrap gap-2">
                            <span className="px-2 py-0.5 rounded bg-slate-800 border border-white/10 text-[11px] font-mono font-bold text-blue-300">
                              #{item.sequenceNo}
                            </span>
                            {activeTab === 'PENDING' && idx === 0 && !searchQuery && (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold uppercase text-emerald-400">
                                Next Up
                              </span>
                            )}
                            <span className="text-xs font-medium text-slate-300 truncate max-w-[220px]">
                              {item.originalFilename}
                            </span>
                            {item.status === 'POSTED' && (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px] font-semibold flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" /> POSTED
                              </span>
                            )}
                            {item.discardedFromCloud && (
                              <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 text-[10px] font-semibold flex items-center gap-1">
                                <ShieldCheck className="w-3 h-3" /> Discarded &amp; Locked
                              </span>
                            )}
                            {item.status === 'FAILED' && (
                              <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 text-[10px] font-semibold">
                                FAILED
                              </span>
                            )}
                          </div>

                          {editingItemId === item.id ? (
                            <div className="flex items-center gap-2 pt-1">
                              <input
                                type="text"
                                value={editingCaption}
                                onChange={(e) => setEditingCaption(e.target.value)}
                                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0d1117] border border-blue-500/50 text-xs text-white focus:outline-none"
                              />
                              <button
                                onClick={() => handleSaveItemCaption(item.id)}
                                className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setEditingItemId(null)}
                                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400 whitespace-pre-wrap break-words">
                              {item.caption || <span className="italic text-slate-600">No caption</span>}
                            </p>
                          )}

                          {item.errorMessage && (
                            <p className="text-[11px] text-rose-400">{item.errorMessage}</p>
                          )}

                          {item.postedAt && (
                            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                              <Clock className="w-3 h-3" />
                              {new Date(item.postedAt).toLocaleString()}
                              {item.facebookPostId && (
                                <a
                                  href={`https://www.facebook.com/${item.facebookPostId}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-blue-400 hover:underline inline-flex items-center gap-1 ml-2"
                                >
                                  View Post <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {item.status === 'PENDING' && (
                            <>
                              <button
                                title="Move up"
                                onClick={() => handleMoveItem(item.id, 'up')}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                title="Move down"
                                onClick={() => handleMoveItem(item.id, 'down')}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                title="Edit caption"
                                onClick={() => {
                                  setEditingItemId(item.id);
                                  setEditingCaption(item.caption);
                                }}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-white/5"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {item.status === 'FAILED' && (
                            <button
                              title="Retry item"
                              onClick={() => handleRetryItem(item.id)}
                              className="p-1.5 rounded-lg text-amber-400 hover:bg-amber-500/10"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            title="Delete item"
                            onClick={() => handleDeleteItem(item.id)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {itemsTotal > items.length && (
                  <div className="px-4 py-2 border-t border-white/10 text-[11px] text-slate-500 text-center">
                    Showing {items.length} of {itemsTotal} items (posts strictly from lowest #sequenceNo first)
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 1-Month Bulk Pack Upload Modal */}
      {showUploadModal && selectedSummary && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#111622] border border-white/10 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-400" />
                  Inject Images / Sequential Pack — {selectedSummary.page.name}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select any number of images (1, 10, or 1-month .zip / folder) and optionally attach captions (.txt / .csv) or type them inline below.
                </p>
              </div>
              <button
                onClick={() => !uploadingPack && setShowUploadModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Step 1: Images / ZIP */}
                <div className="rounded-xl bg-[#0d1117] border border-white/10 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-blue-400" />
                      1. Images / ZIP Archive
                    </span>
                    {rawImageFiles.length > 0 && (
                      <button
                        onClick={() => setRawImageFiles([])}
                        className="text-[11px] text-rose-400 hover:underline"
                      >
                        Clear ({rawImageFiles.length})
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <label className="flex-1 cursor-pointer px-3 py-2.5 rounded-xl bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 text-xs font-semibold text-blue-300 text-center transition">
                      {extractingZip ? 'Reading ZIP...' : 'Select Images or .ZIP'}
                      <input
                        type="file"
                        multiple
                        accept="image/*,.zip"
                        onChange={(e) => {
                          handleImagesOrZipPicked(e.target.files);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <label className="cursor-pointer px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition">
                      <FolderOpen className="w-3.5 h-3.5" />
                      Folder
                      <input
                        type="file"
                        multiple
                        // @ts-expect-error webkitdirectory is supported by Chromium/Edge/Firefox
                        webkitdirectory=""
                        onChange={(e) => {
                          handleImagesOrZipPicked(e.target.files);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Sorted naturally: 1, 2, 3 ... 10, 11</span>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={reverseSort}
                        onChange={(e) => setReverseSort(e.target.checked)}
                        className="rounded border-slate-600 bg-slate-800"
                      />
                      Reverse Z-A
                    </label>
                  </div>
                </div>

                {/* Step 2: Captions .TXT / .CSV */}
                <div className="rounded-xl bg-[#0d1117] border border-white/10 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-emerald-400" />
                      2. Captions File (.txt / .csv)
                    </span>
                    {(captionFileName || captionText) && (
                      <button
                        onClick={() => {
                          setCaptionFileName('');
                          setCaptionText('');
                        }}
                        className="text-[11px] text-rose-400 hover:underline"
                      >
                        Clear ({parsedCaptions.entries.length})
                      </button>
                    )}
                  </div>

                  <label className="block w-full cursor-pointer px-3 py-2.5 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/30 text-xs font-semibold text-emerald-300 text-center transition truncate">
                    {captionFileName ? `Loaded: ${captionFileName}` : 'Select .CSV or .TXT File'}
                    <input
                      type="file"
                      accept=".txt,.csv,text/plain,text/csv,application/vnd.ms-excel"
                      onChange={(e) => {
                        handleCaptionFilePicked(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>

                  <textarea
                    rows={2}
                    value={captionText}
                    onChange={(e) => setCaptionText(e.target.value)}
                    placeholder="Optional: or paste captions directly here (1. ... / CSV)..."
                    className="w-full px-3 py-1.5 rounded-lg bg-[#111622] border border-white/10 text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500"
                  />
                  <div className="text-[11px] text-slate-400 flex items-center justify-between">
                    <span>Detected mode: <strong className="text-slate-200">{parsedCaptions.mode}</strong></span>
                    <span><strong className="text-emerald-400">{parsedCaptions.entries.length}</strong> caption(s)</span>
                  </div>
                </div>
              </div>

              {/* Pairing Preview Table */}
              <div className="rounded-xl bg-[#0d1117] border border-white/10 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-300">
                    Live Pairing Preview ({pairedPreview.length} pairs
                    {pairedPreview.length > 0 && (
                      <>
                        {' • '}
                        {(
                          pairedPreview.reduce((sum, i) => sum + (i.file?.size || 0), 0) /
                          (1024 * 1024)
                        ).toFixed(1)}{' '}
                        MB
                      </>
                    )}
                    )
                  </span>
                  <div className="flex items-center gap-3 text-[11px]">
                    {pairedPreview.some((p) => extractHashtags(p.caption).length > 0) && (
                      <span className="text-blue-400 font-medium">
                        {pairedPreview.filter((p) => extractHashtags(p.caption).length > 0).length} with CSV hashtags
                      </span>
                    )}
                    {pairedPreview.some((p) => p.matchedBy === 'csv-filename') && (
                      <span className="text-emerald-400 font-medium">
                        {pairedPreview.filter((p) => p.matchedBy === 'csv-filename').length} matched by filename
                      </span>
                    )}
                    {rawImageFiles.length > 0 &&
                      parsedCaptions.entries.length > 0 &&
                      rawImageFiles.length !== parsedCaptions.entries.length && (
                        <span className="text-amber-400 font-medium">
                          Count note: {rawImageFiles.length} images vs {parsedCaptions.entries.length} captions
                        </span>
                      )}
                  </div>
                </div>

                {pairedPreview.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    Select images (or ZIP) and captions above to inspect exact #1, #2, #3 pairing.
                  </div>
                ) : (
                  <div className="max-h-60 overflow-y-auto divide-y divide-white/5">
                    {pairedPreview.slice(0, 100).map((pair) => {
                      const tags = extractHashtags(pair.caption);
                      const inlineKey = `${pair.file.name}:${pair.file.size}`;
                      return (
                        <div key={pair.sequenceIndex} className="px-4 py-2 flex items-center gap-3 text-xs">
                          <span className="font-mono font-bold text-blue-400 w-9 shrink-0">
                            #{pair.sequenceIndex}
                          </span>
                          <span className="text-slate-300 truncate w-40 shrink-0" title={pair.filename}>
                            {pair.filename}
                          </span>
                          <span className="text-slate-500 shrink-0">→</span>
                          <input
                            type="text"
                            value={pair.caption}
                            onChange={(e) =>
                              setInlineCaptions((prev) => ({
                                ...prev,
                                [inlineKey]: e.target.value,
                              }))
                            }
                            placeholder="Optional caption for this image..."
                            className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-[#111622] border border-white/10 text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-blue-500"
                          />
                          {tags.length > 0 && (
                            <span
                              className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-medium text-emerald-300 shrink-0 max-w-[180px] truncate"
                              title={tags.join(' ')}
                            >
                              {tags.join(' ')}
                            </span>
                          )}
                        </div>
                      );
                    })}
                    {pairedPreview.length > 100 && (
                      <div className="px-4 py-2 text-[11px] text-slate-500 text-center">
                        + {pairedPreview.length - 100} more paired items ready to upload...
                      </div>
                    )}
                  </div>
                )}
              </div>

              {uploadingPack && (
                <div className="rounded-xl bg-blue-500/10 border border-blue-500/30 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs text-blue-300 font-semibold">
                    <span>
                      Uploading batch {uploadProgress.batch}/{uploadProgress.totalBatches}...
                    </span>
                    <span>
                      {uploadProgress.done} / {uploadProgress.total} images
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-blue-500 transition-all duration-300"
                      style={{
                        width: `${uploadProgress.total > 0 ? Math.round((uploadProgress.done / uploadProgress.total) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0d1117]">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoActivateOnUpload}
                    onChange={(e) => setAutoActivateOnUpload(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-emerald-500 focus:ring-0"
                  />
                  <span>Auto-turn ON Image AutoPost</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={postFirstImmediately}
                    onChange={(e) => setPostFirstImmediately(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-0"
                  />
                  <span>Post #1 immediately</span>
                </label>
              </div>
              <div className="flex items-center justify-end gap-3">
                <button
                  onClick={() => setShowUploadModal(false)}
                  disabled={uploadingPack}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-semibold text-slate-300"
                >
                  Cancel
                </button>
                <button
                  onClick={handleStartBatchUpload}
                  disabled={uploadingPack || pairedPreview.length === 0}
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-40 text-xs font-semibold uppercase tracking-wider text-white flex items-center gap-2"
                >
                  {uploadingPack ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Uploading...
                    </>
                  ) : (
                    <>
                      <UploadCloud className="w-3.5 h-3.5" /> Queue {pairedPreview.length} Image(s)
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
