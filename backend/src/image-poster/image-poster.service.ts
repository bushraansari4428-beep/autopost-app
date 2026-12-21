import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { PrismaService } from '../prisma/prisma.service';
import { FacebookService } from '../facebook/facebook.service';
import { LogsService } from '../logs/logs.service';
import { MegaService } from '../workers/mega.service';
import { stripImageMetadata } from './image-metadata.util';

export interface CampaignSettingsInput {
  isActive?: boolean;
  postsPerDay?: number;
  intervalMinutes?: number;
  startTimePkt?: string;
  customSlotsPkt?: string | null;
  customHashtags?: string | null;
  stripMetadata?: boolean;
  isAiGenerated?: boolean;
}

export interface BatchItemMetadata {
  originalFilename: string;
  caption?: string;
  hashtags?: string;
  sequenceNo?: number;
}

@Injectable()
export class ImagePosterService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ImagePosterService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;
  private isTickRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly facebookService: FacebookService,
    private readonly megaService: MegaService,
    private readonly logsService: LogsService,
  ) {}

  onModuleInit() {
    if (process.env.GITHUB_ACTIONS !== 'true' && process.env.IS_WORKER !== 'true') {
      this.logger.log('Image AutoPost 24/7 Sequential Scheduler initialized (60s tick)');
      this.recoverStuckProcessingItems().catch(() => {});
      this.schedulerTimer = setInterval(() => {
        this.runScheduledTick().catch((err) =>
          this.logger.error(`Image AutoPost scheduler error: ${err?.message || err}`),
        );
      }, 60000);
      setTimeout(() => {
        this.runScheduledTick().catch(() => {});
      }, 12000);
      setTimeout(() => {
        this.runOneTimeMegaVideoPurge().catch((err) =>
          this.logger.error(`One-time MEGA purge error: ${err?.message || err}`),
        );
      }, 20000);
    }
  }

  onModuleDestroy() {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private async recoverStuckProcessingItems() {
    const staleBefore = new Date(Date.now() - 10 * 60 * 1000);
    await this.prisma.imageQueueItem.updateMany({
      where: {
        status: 'PROCESSING',
        updatedAt: { lt: staleBefore },
      },
      data: {
        status: 'PENDING',
        errorMessage: 'Recovered after server restart before upload finished.',
      },
    });
  }

  private getPktDateStr(date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Karachi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }

  private normalizeStartTime(value?: string | null): string {
    const raw = (value || '09:00').trim();
    const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
    if (!match) return '09:00';
    const hh = Math.min(23, Math.max(0, Number(match[1])));
    const mm = Math.min(59, Math.max(0, Number(match[2])));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  private getPktStartDate(pktDateStr: string, startTimePkt: string): Date {
    const normalized = this.normalizeStartTime(startTimePkt);
    return new Date(`${pktDateStr}T${normalized}:00+05:00`);
  }

  private parseCustomSlots(raw?: string | null): string[] {
    if (!raw || !raw.trim()) return [];
    const seen = new Set<string>();
    const parsed: Array<{ label: string; mins: number }> = [];
    for (const part of raw.split(/[\s,;]+/)) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(part.trim());
      if (!m) continue;
      const hh = Math.min(23, Math.max(0, Number(m[1])));
      const mm = Math.min(59, Math.max(0, Number(m[2])));
      const label = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      if (!seen.has(label)) {
        seen.add(label);
        parsed.push({ label, mins: hh * 60 + mm });
      }
    }
    parsed.sort((a, b) => a.mins - b.mins);
    return parsed.slice(0, 24).map((p) => p.label);
  }

  /**
   * Anchors a 24h posting cycle at startTimePkt (supports overnight schedules like 5:00 PM -> 8:00 AM PKT).
   */
  private getCampaignCycle(startTimePkt: string, now = new Date(), customSlotsPkt?: string | null) {
    const customSlots = this.parseCustomSlots(customSlotsPkt);
    const todayPkt = this.getPktDateStr(now);
    if (customSlots.length > 0) {
      const dayStart = this.getPktStartDate(todayPkt, '00:00');
      return {
        cycleKey: todayPkt,
        cycleStart: dayStart,
        nextCycleStart: new Date(dayStart.getTime() + 24 * 60 * 60 * 1000),
      };
    }

    const startToday = this.getPktStartDate(todayPkt, startTimePkt);
    if (now.getTime() >= startToday.getTime()) {
      return {
        cycleKey: todayPkt,
        cycleStart: startToday,
        nextCycleStart: new Date(startToday.getTime() + 24 * 60 * 60 * 1000),
      };
    }
    const prevCycleStart = new Date(startToday.getTime() - 24 * 60 * 60 * 1000);
    return {
      cycleKey: this.getPktDateStr(prevCycleStart),
      cycleStart: prevCycleStart,
      nextCycleStart: startToday,
    };
  }

  private computeNextRunAt(params: {
    isActive: boolean;
    postsPerDay: number;
    intervalMinutes: number;
    startTimePkt: string;
    customSlotsPkt?: string | null;
    postedToday: number;
    lastPostedDatePkt: string | null;
    lastPostedAt: Date | null;
    previousScheduledAt?: Date | null;
    now?: Date;
  }): Date | null {
    if (!params.isActive) return null;
    const now = params.now || new Date();
    const customSlots = this.parseCustomSlots(params.customSlotsPkt);

    if (customSlots.length > 0) {
      const todayPkt = this.getPktDateStr(now);
      const tomorrowPkt = this.getPktDateStr(
        new Date(this.getPktStartDate(todayPkt, '00:00').getTime() + 24 * 60 * 60 * 1000),
      );
      const postedInDay = params.lastPostedDatePkt === todayPkt ? params.postedToday : 0;

      if (postedInDay >= customSlots.length) {
        return this.getPktStartDate(tomorrowPkt, customSlots[0]);
      }

      const candidateDates = [
        ...customSlots.map((s) => this.getPktStartDate(todayPkt, s)),
        ...customSlots.map((s) => this.getPktStartDate(tomorrowPkt, s)),
      ];

      // Allow 60s grace on initial save; after a post fires, move strictly past both now and that slot's clock minute
      const minThreshold = params.lastPostedAt
        ? Math.max(
            now.getTime() - 60_000,
            Math.max(params.lastPostedAt.getTime(), params.previousScheduledAt?.getTime() || 0) + 59_000,
          )
        : now.getTime() - 60_000;

      return (
        candidateDates.find((d) => d.getTime() > minThreshold) ||
        this.getPktStartDate(tomorrowPkt, customSlots[0])
      );
    }

    const { cycleKey, cycleStart, nextCycleStart } = this.getCampaignCycle(params.startTimePkt, now);
    const postedInCycle = params.lastPostedDatePkt === cycleKey ? params.postedToday : 0;

    if (postedInCycle >= params.postsPerDay) {
      return nextCycleStart;
    }

    const gapMs = Math.max(5, params.intervalMinutes) * 60 * 1000;

    if (postedInCycle > 0 && params.lastPostedAt) {
      const nextByGap = new Date(params.lastPostedAt.getTime() + gapMs);
      return nextByGap.getTime() < cycleStart.getTime() ? cycleStart : nextByGap;
    }

    // 0 posts in current cycle: if within this cycle's active slot span, run now; otherwise wait for nextCycleStart
    const cycleWindowEnd = new Date(cycleStart.getTime() + Math.max(0, params.postsPerDay - 1) * gapMs);
    if (now.getTime() <= cycleWindowEnd.getTime()) {
      return now;
    }

    return nextCycleStart;
  }

  private async getAccessiblePages(user: any) {
    if (user?.role === 'ADMIN') {
      return this.prisma.facebookPage.findMany({
        where: { OR: [{ userId: user.id }, { userId: null }] },
        orderBy: { name: 'asc' },
      });
    }
    return this.prisma.facebookPage.findMany({
      where: { userId: user.id },
      orderBy: { name: 'asc' },
    });
  }

  private async assertPageAccess(facebookPageId: string, user: any) {
    const page = await this.prisma.facebookPage.findUnique({
      where: { id: facebookPageId },
      include: { user: { select: { id: true, megaEmail: true, megaPassword: true } } },
    });
    if (!page) {
      throw new NotFoundException('Facebook Page not found.');
    }
    if (user.role === 'ADMIN') {
      if (page.userId && page.userId !== user.id) {
        throw new ForbiddenException('You do not have access to this Facebook Page.');
      }
      return page;
    }
    if (page.userId !== user.id) {
      throw new ForbiddenException('You do not have access to this Facebook Page.');
    }
    return page;
  }

  private async assertCampaignAccess(campaignId: string, user: any) {
    const campaign = await this.prisma.imageCampaign.findUnique({
      where: { id: campaignId },
      include: {
        facebookPage: true,
        user: { select: { id: true, megaEmail: true, megaPassword: true } },
      },
    });
    if (!campaign) {
      throw new NotFoundException('Image campaign not found.');
    }
    if (user.role === 'ADMIN') {
      if (campaign.userId !== user.id && campaign.facebookPage.userId && campaign.facebookPage.userId !== user.id) {
        throw new ForbiddenException('Access denied.');
      }
      return campaign;
    }
    if (campaign.userId !== user.id) {
      throw new ForbiddenException('Access denied.');
    }
    return campaign;
  }

  private async ensureCampaign(facebookPageId: string, user: any) {
    const page = await this.assertPageAccess(facebookPageId, user);
    let campaign = await this.prisma.imageCampaign.findUnique({
      where: { facebookPageId: page.id },
      include: {
        user: { select: { id: true, megaEmail: true, megaPassword: true } },
        facebookPage: true,
      },
    });

    if (!campaign) {
      const now = new Date();
      const todayPkt = this.getPktDateStr(now);
      campaign = await this.prisma.imageCampaign.create({
        data: {
          userId: page.userId || user.id,
          facebookPageId: page.id,
          isActive: false,
          postsPerDay: 6,
          intervalMinutes: 120,
          startTimePkt: '09:00',
          stripMetadata: true,
          isAiGenerated: true,
          postedToday: 0,
          lastPostedDatePkt: todayPkt,
          nextRunAt: null,
        },
        include: {
          user: { select: { id: true, megaEmail: true, megaPassword: true } },
          facebookPage: true,
        },
      });
    }

    return campaign;
  }

  async getOverview(user: any) {
    const pages = await this.getAccessiblePages(user);
    const pageIds = pages.map((p) => p.id);
    const todayPkt = this.getPktDateStr();

    const campaigns = await this.prisma.imageCampaign.findMany({
      where: { facebookPageId: { in: pageIds } },
    });

    const mappings = await this.prisma.mapping.findMany({
      where: { facebookPageId: { in: pageIds } },
      include: {
        source: {
          select: { id: true, platform: true, name: true, url: true },
        },
      },
    });
    const mappingByPageId = new Map(mappings.map((m) => [m.facebookPageId, m]));

    const groupedCounts = await this.prisma.imageQueueItem.groupBy({
      by: ['campaignId', 'status'],
      where: { facebookPageId: { in: pageIds } },
      _count: { _all: true },
    });

    const countsMap = new Map<
      string,
      { pending: number; processing: number; posted: number; failed: number }
    >();
    for (const row of groupedCounts) {
      const entry = countsMap.get(row.campaignId) || {
        pending: 0,
        processing: 0,
        posted: 0,
        failed: 0,
      };
      const cnt = row._count._all;
      if (row.status === 'PENDING') entry.pending = cnt;
      else if (row.status === 'PROCESSING') entry.processing = cnt;
      else if (row.status === 'POSTED') entry.posted = cnt;
      else if (row.status === 'FAILED') entry.failed = cnt;
      countsMap.set(row.campaignId, entry);
    }

    const campaignByPageId = new Map(campaigns.map((c) => [c.facebookPageId, c]));

    let totalPending = 0;
    let totalPosted = 0;
    let totalFailed = 0;
    let activeCampaigns = 0;
    let videoMappedPages = 0;

    const now = new Date();
    const pageSummaries = pages.map((p) => {
      const c = campaignByPageId.get(p.id) || null;
      const m = mappingByPageId.get(p.id) || null;
      const counts = c ? countsMap.get(c.id) || { pending: 0, processing: 0, posted: 0, failed: 0 } : { pending: 0, processing: 0, posted: 0, failed: 0 };
      const cycleKey = c
        ? this.getCampaignCycle(c.startTimePkt, now, c.customSlotsPkt).cycleKey
        : todayPkt;
      const effectivePostedToday = c && c.lastPostedDatePkt === cycleKey ? c.postedToday : 0;
      const postsPerDay = c?.postsPerDay || 6;
      const estimatedDaysLeft =
        counts.pending > 0 && postsPerDay > 0 ? Math.ceil(counts.pending / postsPerDay) : 0;

      totalPending += counts.pending;
      totalPosted += counts.posted;
      totalFailed += counts.failed;
      if (c?.isActive) activeCampaigns++;
      if (m?.source?.platform && m.source.platform !== 'MEGA_CLOUD') {
        videoMappedPages++;
      }

      return {
        page: {
          id: p.id,
          pageId: p.pageId,
          name: p.name,
          status: p.status,
          tokenExpiry: p.tokenExpiry,
        },
        videoMapping: m
          ? {
              id: m.id,
              status: m.status,
              platform: m.source?.platform || null,
              sourceName: m.source?.name || null,
              sourceUrl: m.source?.url || null,
              scheduledTime: m.scheduledTime || null,
              videosPerDay: m.videosPerDay ?? 1,
            }
          : null,
        campaign: c
          ? {
              ...c,
              postedToday: effectivePostedToday,
            }
          : null,
        counts: {
          ...counts,
          estimatedDaysLeft,
        },
      };
    });

    return {
      todayPkt,
      stats: {
        connectedPages: pages.length,
        activeCampaigns,
        videoMappedPages,
        totalPending,
        totalPosted,
        totalFailed,
      },
      pages: pageSummaries,
    };
  }

  async upsertCampaignSettings(facebookPageId: string, user: any, input: CampaignSettingsInput) {
    const campaign = await this.ensureCampaign(facebookPageId, user);
    const now = new Date();

    const customSlotsPkt =
      input.customSlotsPkt !== undefined
        ? (() => {
            const parsed = this.parseCustomSlots(input.customSlotsPkt);
            return parsed.length > 0 ? parsed.join(',') : null;
          })()
        : campaign.customSlotsPkt;

    const customSlots = this.parseCustomSlots(customSlotsPkt);
    const postsPerDay =
      customSlots.length > 0
        ? customSlots.length
        : input.postsPerDay !== undefined
          ? Math.min(100, Math.max(1, Math.round(Number(input.postsPerDay) || 6)))
          : campaign.postsPerDay;

    const intervalMinutes =
      input.intervalMinutes !== undefined
        ? Math.min(1440, Math.max(5, Math.round(Number(input.intervalMinutes) || 120)))
        : campaign.intervalMinutes;

    const startTimePkt =
      customSlots.length > 0
        ? customSlots[0]
        : input.startTimePkt !== undefined
          ? this.normalizeStartTime(input.startTimePkt)
          : campaign.startTimePkt;

    const isActive = input.isActive !== undefined ? Boolean(input.isActive) : campaign.isActive;
    const stripMetadata =
      input.stripMetadata !== undefined ? Boolean(input.stripMetadata) : campaign.stripMetadata;
    const isAiGenerated =
      input.isAiGenerated !== undefined ? Boolean(input.isAiGenerated) : campaign.isAiGenerated;
    const customHashtags =
      input.customHashtags !== undefined
        ? (input.customHashtags || '').trim() || null
        : campaign.customHashtags;

    const { cycleKey } = this.getCampaignCycle(startTimePkt, now, customSlotsPkt);
    // Preserve same-calendar-day or same-cycle posted count when tweaking schedule mid-day
    const postedToday =
      campaign.lastPostedDatePkt === cycleKey || campaign.lastPostedDatePkt === this.getPktDateStr(now)
        ? campaign.postedToday
        : 0;
    const nextRunAt = this.computeNextRunAt({
      isActive,
      postsPerDay,
      intervalMinutes,
      startTimePkt,
      customSlotsPkt,
      postedToday,
      lastPostedDatePkt: cycleKey,
      lastPostedAt: campaign.lastPostedAt,
      now,
    });

    return this.prisma.imageCampaign.update({
      where: { id: campaign.id },
      data: {
        isActive,
        postsPerDay,
        intervalMinutes,
        startTimePkt,
        customSlotsPkt,
        stripMetadata,
        isAiGenerated,
        customHashtags,
        postedToday,
        lastPostedDatePkt: cycleKey,
        nextRunAt,
        lastError: isActive ? null : campaign.lastError,
      },
    });
  }

  /**
   * Combine an item's caption (including any CSV hashtags) with optional campaign-level permanent hashtags without duplicating tags.
   */
  public buildFinalFacebookCaption(itemCaption?: string | null, customHashtags?: string | null): string {
    const base = (itemCaption || '').trim();
    const rawCustom = (customHashtags || '').trim();
    if (!rawCustom) return base;

    const normalizedCustom = rawCustom.replace(/#{2,}([A-Za-z0-9_])/g, '#$1');
    const customTokens = normalizedCustom.split(/[\s,]+/).filter(Boolean);
    const existingTagSet = new Set(
      (base.match(/#+[A-Za-z0-9_\u00C0-\u024F\u0900-\u097F\u0600-\u06FF]+/g) || []).map((t) =>
        `#${t.replace(/^#+/, '').toLowerCase()}`,
      ),
    );

    const remainingTokens: string[] = [];
    for (const token of customTokens) {
      if (token.startsWith('#')) {
        const key = `#${token.replace(/^#+/, '').toLowerCase()}`;
        if (existingTagSet.has(key)) continue;
        existingTagSet.add(key);
        remainingTokens.push(`#${token.replace(/^#+/, '')}`);
      } else {
        remainingTokens.push(token);
      }
    }

    const extra = remainingTokens.join(' ').trim();
    if (!extra) return base;
    return base ? `${base}\n\n${extra}` : extra;
  }

  async uploadBatch(
    facebookPageId: string,
    user: any,
    files: Express.Multer.File[],
    itemsMetaRaw: string,
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('No image files received in batch.');
    }

    let itemsMeta: BatchItemMetadata[] = [];
    try {
      itemsMeta = itemsMetaRaw ? JSON.parse(itemsMetaRaw) : [];
    } catch {
      throw new BadRequestException('Invalid items metadata JSON payload.');
    }

    const campaign = await this.ensureCampaign(facebookPageId, user);
    const megaEmail = campaign.user?.megaEmail || undefined;
    const megaPassword = campaign.user?.megaPassword || undefined;
    const folderName = `AutoPost_ImageQueue_${campaign.facebookPage.pageId}`;

    // Load all existing hashes for strict anti-repeat protection across PENDING, PROCESSING, POSTED
    const existingItems = await this.prisma.imageQueueItem.findMany({
      where: { campaignId: campaign.id },
      select: { imageHash: true, captionHash: true, caption: true, sequenceNo: true },
    });

    const existingImageHashes = new Set(existingItems.map((i) => i.imageHash));
    const existingCaptionHashes = new Set(
      existingItems.filter((i) => (i.caption || '').trim().length > 0).map((i) => i.captionHash),
    );
    let maxSequence = existingItems.reduce((max, i) => Math.max(max, i.sequenceNo), 0);

    const results = {
      uploaded: 0,
      skippedDuplicateImage: 0,
      skippedDuplicateCaption: 0,
      failed: 0,
      errors: [] as string[],
      createdItems: [] as any[],
    };

    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      const meta = itemsMeta[idx] || { originalFilename: file.originalname, caption: '' };
      const originalFilename = (meta.originalFilename || file.originalname || `image_${idx + 1}.jpg`).trim();
      const caption = this.buildFinalFacebookCaption(meta.caption || '', meta.hashtags || '');

      // Hash raw uploaded bytes so re-uploading the exact original image later is always caught
      const imageHash = crypto.createHash('sha256').update(file.buffer).digest('hex');
      const normalizedCaption = caption.toLowerCase().replace(/\s+/g, ' ').trim();
      const captionHash = crypto.createHash('sha256').update(normalizedCaption).digest('hex');

      if (existingImageHashes.has(imageHash)) {
        results.skippedDuplicateImage++;
        continue;
      }

      if (normalizedCaption.length > 0 && existingCaptionHashes.has(captionHash)) {
        results.skippedDuplicateCaption++;
        continue;
      }

      try {
        const bufferToUpload = campaign.stripMetadata
          ? stripImageMetadata(file.buffer, file.mimetype)
          : file.buffer;

        const safeBaseName = originalFilename.replace(/[^\w.\-() ]+/g, '_');
        maxSequence += 1;
        const seqName = `${String(maxSequence).padStart(5, '0')}_${safeBaseName}`;
        let megaUrl: string;
        try {
          megaUrl = await this.megaService.uploadFile(
            seqName,
            bufferToUpload,
            megaEmail,
            megaPassword,
            folderName,
          );
        } catch {
          // One automatic retry for transient MEGA socket hiccup on large packs
          megaUrl = await this.megaService.uploadFile(
            seqName,
            bufferToUpload,
            megaEmail,
            megaPassword,
            folderName,
          );
        }

        const created = await this.prisma.imageQueueItem.create({
          data: {
            campaignId: campaign.id,
            facebookPageId: campaign.facebookPageId,
            sequenceNo: maxSequence,
            originalFilename,
            caption,
            imageHash,
            captionHash,
            megaUrl,
            mimeType: file.mimetype || 'image/jpeg',
            fileSizeBytes: bufferToUpload.length,
            status: 'PENDING',
          },
        });

        existingImageHashes.add(imageHash);
        if (normalizedCaption.length > 0) {
          existingCaptionHashes.add(captionHash);
        }

        results.uploaded++;
        results.createdItems.push({
          id: created.id,
          sequenceNo: created.sequenceNo,
          originalFilename: created.originalFilename,
          status: created.status,
        });
      } catch (err: any) {
        maxSequence -= 1;
        results.failed++;
        results.errors.push(`${originalFilename}: ${err?.message || 'Upload failed'}`);
      }
    }

    // If campaign is active and had no upcoming run scheduled, arm nextRunAt
    if (results.uploaded > 0 && campaign.isActive && !campaign.nextRunAt) {
      const nextRunAt = this.computeNextRunAt({
        isActive: true,
        postsPerDay: campaign.postsPerDay,
        intervalMinutes: campaign.intervalMinutes,
        startTimePkt: campaign.startTimePkt,
        customSlotsPkt: campaign.customSlotsPkt,
        postedToday: campaign.postedToday,
        lastPostedDatePkt: campaign.lastPostedDatePkt,
        lastPostedAt: campaign.lastPostedAt,
      });
      await this.prisma.imageCampaign.update({
        where: { id: campaign.id },
        data: { nextRunAt },
      });
    }

    if (results.uploaded > 0) {
      await this.logsService.log(
        'INFO',
        `[Image AutoPost] Queued ${results.uploaded} sequential image(s) for ${campaign.facebookPage.name}`,
        { pageId: campaign.facebookPageId, campaignId: campaign.id },
        campaign.userId,
      );
    }

    return results;
  }

  async getCampaignItems(
    facebookPageId: string,
    user: any,
    statusFilter?: string,
    limit = 100,
    offset = 0,
  ) {
    const campaign = await this.ensureCampaign(facebookPageId, user);
    const take = Math.min(200, Math.max(1, Number(limit) || 100));
    const skip = Math.max(0, Number(offset) || 0);

    const where: any = { campaignId: campaign.id };
    if (statusFilter === 'PENDING') {
      where.status = { in: ['PENDING', 'PROCESSING'] };
    } else if (statusFilter === 'HISTORY') {
      where.status = { in: ['POSTED', 'FAILED'] };
    } else if (statusFilter) {
      where.status = statusFilter;
    }

    const orderBy: any =
      statusFilter === 'HISTORY'
        ? [{ postedAt: 'desc' }, { updatedAt: 'desc' }]
        : [{ sequenceNo: 'asc' }];

    const [items, total] = await Promise.all([
      this.prisma.imageQueueItem.findMany({
        where,
        orderBy,
        take,
        skip,
      }),
      this.prisma.imageQueueItem.count({ where }),
    ]);

    return { items, total, campaignId: campaign.id };
  }

  async updateItemCaption(itemId: string, user: any, caption: string) {
    const item = await this.prisma.imageQueueItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException('Queue item not found.');
    await this.assertCampaignAccess(item.campaignId, user);

    if (item.status === 'POSTED') {
      throw new BadRequestException('Cannot edit an already posted item.');
    }

    const trimmed = (caption || '').trim();
    const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ').trim();
    const captionHash = crypto.createHash('sha256').update(normalized).digest('hex');

    if (normalized.length > 0) {
      const conflict = await this.prisma.imageQueueItem.findFirst({
        where: {
          campaignId: item.campaignId,
          captionHash,
          id: { not: item.id },
        },
        select: { id: true, sequenceNo: true },
      });
      if (conflict) {
        throw new BadRequestException(
          `This caption already exists on sequence #${conflict.sequenceNo}. Duplicates are blocked.`,
        );
      }
    }

    return this.prisma.imageQueueItem.update({
      where: { id: item.id },
      data: { caption: trimmed, captionHash },
    });
  }

  async syncCaptionsFromCsv(
    facebookPageId: string,
    user: any,
    payload: {
      mode?: string;
      entries: Array<{ filename?: string; caption: string; sequenceNo: number }>;
    },
  ) {
    const entries = Array.isArray(payload?.entries) ? payload.entries : [];
    if (entries.length === 0) {
      throw new BadRequestException('No valid captions/rows found in file.');
    }

    const campaign = await this.ensureCampaign(facebookPageId, user);
    const items = await this.prisma.imageQueueItem.findMany({
      where: { campaignId: campaign.id, status: { in: ['PENDING', 'FAILED'] } },
      orderBy: { sequenceNo: 'asc' },
      select: { id: true, sequenceNo: true, originalFilename: true, caption: true },
    });

    const stripExt = (name: string) => {
      const base = (name.split('/').pop()?.split('\\').pop() || name).trim().toLowerCase();
      const dot = base.lastIndexOf('.');
      return dot > 0 ? base.slice(0, dot) : base;
    };

    const byExact = new Map<string, string>();
    const byStem = new Map<string, string>();
    const byNumStem = new Map<string, string>();
    const bySeq = new Map<number, string>();

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const seq = Number(e.sequenceNo) || i + 1;
      bySeq.set(seq, e.caption || '');
      const fn = (e.filename || '').trim().toLowerCase();
      if (!fn) continue;
      const base = fn.split('/').pop()?.split('\\').pop() || fn;
      if (!byExact.has(base)) byExact.set(base, e.caption || '');
      const stem = stripExt(base);
      if (stem && !byStem.has(stem)) byStem.set(stem, e.caption || '');
      if (/^\d+$/.test(stem)) {
        const nk = String(Number(stem));
        if (!byNumStem.has(nk)) byNumStem.set(nk, e.caption || '');
      }
    }

    let updated = 0;
    let unchanged = 0;
    let unmatched = 0;
    const ops: Array<{ id: string; caption: string; captionHash: string }> = [];

    for (const item of items) {
      const lower = (item.originalFilename || '').trim().toLowerCase();
      const stem = stripExt(lower);
      const nk = /^\d+$/.test(stem) ? String(Number(stem)) : '';
      const matched =
        byExact.get(lower) ??
        byStem.get(stem) ??
        (nk ? byNumStem.get(nk) : undefined) ??
        (payload?.mode !== 'csv-mapped' ? bySeq.get(item.sequenceNo) : bySeq.get(item.sequenceNo));

      if (matched === undefined) {
        unmatched++;
        continue;
      }

      const nextCaption = this.buildFinalFacebookCaption(matched, '');
      if (nextCaption === item.caption) {
        unchanged++;
        continue;
      }

      const normalized = nextCaption.toLowerCase().replace(/\s+/g, ' ').trim();
      const captionHash = crypto.createHash('sha256').update(normalized).digest('hex');
      ops.push({ id: item.id, caption: nextCaption, captionHash });
    }

    for (let i = 0; i < ops.length; i += 25) {
      const slice = ops.slice(i, i + 25);
      await Promise.all(
        slice.map((op) =>
          this.prisma.imageQueueItem.update({
            where: { id: op.id },
            data: { caption: op.caption, captionHash: op.captionHash },
          }),
        ),
      );
    }
    updated = ops.length;

    if (updated > 0) {
      await this.logsService.log(
        'INFO',
        `[Image AutoPost] Synced CSV captions & hashtags for ${updated}/${items.length} queued item(s) on ${campaign.facebookPage.name}`,
        { pageId: campaign.facebookPageId, updated, unchanged, unmatched },
        campaign.userId,
      );
    }

    return { totalPending: items.length, updated, unchanged, unmatched };
  }

  async moveItemSequence(itemId: string, user: any, direction: 'up' | 'down') {
    const item = await this.prisma.imageQueueItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException('Queue item not found.');
    await this.assertCampaignAccess(item.campaignId, user);

    if (item.status !== 'PENDING') {
      throw new BadRequestException('Only PENDING items can be reordered.');
    }

    const neighbor = await this.prisma.imageQueueItem.findFirst({
      where: {
        campaignId: item.campaignId,
        status: 'PENDING',
        sequenceNo: direction === 'up' ? { lt: item.sequenceNo } : { gt: item.sequenceNo },
      },
      orderBy: { sequenceNo: direction === 'up' ? 'desc' : 'asc' },
    });

    if (!neighbor) return { swapped: false };

    await this.prisma.$transaction([
      this.prisma.imageQueueItem.update({
        where: { id: item.id },
        data: { sequenceNo: neighbor.sequenceNo },
      }),
      this.prisma.imageQueueItem.update({
        where: { id: neighbor.id },
        data: { sequenceNo: item.sequenceNo },
      }),
    ]);

    return { swapped: true };
  }

  async retryFailedItem(itemId: string, user: any) {
    const item = await this.prisma.imageQueueItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException('Queue item not found.');
    await this.assertCampaignAccess(item.campaignId, user);

    if (item.status !== 'FAILED') {
      throw new BadRequestException('Only FAILED items can be retried.');
    }
    if (!item.megaUrl) {
      throw new BadRequestException('Cloud media URL is missing for this item.');
    }

    return this.prisma.imageQueueItem.update({
      where: { id: item.id },
      data: { status: 'PENDING', errorMessage: null },
    });
  }

  async deleteQueueItem(itemId: string, user: any) {
    const item = await this.prisma.imageQueueItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException('Queue item not found.');
    const campaign = await this.assertCampaignAccess(item.campaignId, user);

    if (item.megaUrl) {
      const megaEmail = campaign.user?.megaEmail || undefined;
      const megaPassword = campaign.user?.megaPassword || undefined;
      await this.megaService.deleteFile(item.megaUrl, megaEmail, megaPassword).catch(() => false);
    }

    await this.prisma.imageQueueItem.delete({ where: { id: item.id } });
    return { deleted: true };
  }

  async clearPendingQueue(facebookPageId: string, user: any) {
    const campaign = await this.ensureCampaign(facebookPageId, user);
    const pendingItems = await this.prisma.imageQueueItem.findMany({
      where: { campaignId: campaign.id, status: { in: ['PENDING', 'FAILED'] } },
      select: { id: true, megaUrl: true },
    });

    const megaEmail = campaign.user?.megaEmail || undefined;
    const megaPassword = campaign.user?.megaPassword || undefined;

    for (const item of pendingItems) {
      if (item.megaUrl) {
        await this.megaService.deleteFile(item.megaUrl, megaEmail, megaPassword).catch(() => false);
      }
    }

    const res = await this.prisma.imageQueueItem.deleteMany({
      where: { campaignId: campaign.id, status: { in: ['PENDING', 'FAILED'] } },
    });

    return { deletedCount: res.count };
  }

  async postNextNow(facebookPageId: string, user: any) {
    const campaign = await this.ensureCampaign(facebookPageId, user);
    return this.executeSinglePostForCampaign(campaign.id, true);
  }

  async runScheduledTick() {
    if (this.isTickRunning) return;
    this.isTickRunning = true;

    try {
      const now = new Date();

      const dueCampaigns = await this.prisma.imageCampaign.findMany({
        where: {
          isActive: true,
          OR: [{ nextRunAt: null }, { nextRunAt: { lte: now } }],
        },
        include: { facebookPage: true },
      });

      for (const campaign of dueCampaigns) {
        if (campaign.facebookPage.status !== 'ACTIVE') continue;

        const customSlots = this.parseCustomSlots(campaign.customSlotsPkt);
        const { cycleKey, cycleStart, nextCycleStart } = this.getCampaignCycle(
          campaign.startTimePkt,
          now,
          campaign.customSlotsPkt,
        );
        let effectivePostedToday =
          campaign.lastPostedDatePkt === cycleKey ? campaign.postedToday : 0;

        if (campaign.lastPostedDatePkt !== cycleKey) {
          await this.prisma.imageCampaign.update({
            where: { id: campaign.id },
            data: { postedToday: 0, lastPostedDatePkt: cycleKey },
          });
        }

        const effectiveLimit = customSlots.length > 0 ? customSlots.length : campaign.postsPerDay;
        if (effectivePostedToday >= effectiveLimit) {
          const resetTarget =
            customSlots.length > 0
              ? this.computeNextRunAt({
                  isActive: true,
                  postsPerDay: effectiveLimit,
                  intervalMinutes: campaign.intervalMinutes,
                  startTimePkt: campaign.startTimePkt,
                  customSlotsPkt: campaign.customSlotsPkt,
                  postedToday: effectivePostedToday,
                  lastPostedDatePkt: cycleKey,
                  lastPostedAt: campaign.lastPostedAt,
                  now,
                })
              : nextCycleStart;
          await this.prisma.imageCampaign.update({
            where: { id: campaign.id },
            data: { nextRunAt: resetTarget },
          });
          continue;
        }

        if (customSlots.length === 0) {
          const gapMs = Math.max(5, campaign.intervalMinutes) * 60 * 1000;
          const cycleWindowEnd = new Date(
            cycleStart.getTime() + Math.max(0, campaign.postsPerDay - 1) * gapMs,
          );
          if (effectivePostedToday === 0 && now.getTime() > cycleWindowEnd.getTime()) {
            await this.prisma.imageCampaign.update({
              where: { id: campaign.id },
              data: { nextRunAt: nextCycleStart },
            });
            continue;
          }
        }

        await this.executeSinglePostForCampaign(campaign.id, false);
      }
    } finally {
      this.isTickRunning = false;
    }
  }

  private async executeSinglePostForCampaign(campaignId: string, isManual: boolean) {
    const campaign = await this.prisma.imageCampaign.findUnique({
      where: { id: campaignId },
      include: {
        facebookPage: true,
        user: { select: { id: true, megaEmail: true, megaPassword: true } },
      },
    });

    if (!campaign) {
      if (isManual) throw new NotFoundException('Campaign not found.');
      return { posted: false, reason: 'Campaign not found' };
    }

    const nextItem = await this.prisma.imageQueueItem.findFirst({
      where: { campaignId: campaign.id, status: 'PENDING' },
      orderBy: { sequenceNo: 'asc' },
    });

    if (!nextItem) {
      if (isManual) {
        throw new BadRequestException('No pending images left in queue for this page.');
      }
      // Pause nextRunAt until midnight/new upload check so empty campaigns stay quiet
      const nextCheck = new Date(Date.now() + 15 * 60 * 1000);
      await this.prisma.imageCampaign.update({
        where: { id: campaign.id },
        data: { nextRunAt: nextCheck },
      });
      return { posted: false, reason: 'Queue empty' };
    }

    // Atomic lock so scheduler + manual button never double-post the same item
    const lock = await this.prisma.imageQueueItem.updateMany({
      where: { id: nextItem.id, status: 'PENDING' },
      data: { status: 'PROCESSING', attempts: { increment: 1 } },
    });

    if (lock.count === 0) {
      if (isManual) throw new BadRequestException('Next item is already processing.');
      return { posted: false, reason: 'Locked by concurrent worker' };
    }

    let tempFilePath: string | null = null;
    try {
      if (!nextItem.megaUrl) {
        throw new Error('Missing cloud storage link for queued image.');
      }

      tempFilePath = await this.megaService.downloadFile(nextItem.megaUrl);
      let imageBuffer: Buffer = fs.readFileSync(tempFilePath);

      if (campaign.stripMetadata) {
        imageBuffer = stripImageMetadata(imageBuffer, nextItem.mimeType);
      }

      const finalCaption = this.buildFinalFacebookCaption(nextItem.caption, campaign.customHashtags);

      const fbRes = await this.facebookService.uploadPhoto(
        campaign.facebookPage.pageId,
        campaign.facebookPage.accessToken,
        imageBuffer,
        finalCaption || undefined,
        nextItem.originalFilename || 'photo.jpg',
      );

      const fbPostId = fbRes?.post_id || fbRes?.id || null;
      if (fbPostId && campaign.isAiGenerated) {
        await this.facebookService.markPostAsAiGenerated(
          fbPostId,
          campaign.facebookPage.accessToken,
        );
      }
      const now = new Date();
      const { cycleKey } = this.getCampaignCycle(
        campaign.startTimePkt,
        now,
        campaign.customSlotsPkt,
      );

      // Immediately discard image binary from MEGA cloud so it can never clutter or repeat
      let discarded = false;
      try {
        const megaEmail = campaign.user?.megaEmail || undefined;
        const megaPassword = campaign.user?.megaPassword || undefined;
        discarded = await this.megaService.deleteFile(nextItem.megaUrl, megaEmail, megaPassword);
      } catch (delErr: any) {
        this.logger.warn(
          `[Image AutoPost] Posted #${nextItem.sequenceNo} (${nextItem.originalFilename}), but cloud cleanup failed: ${delErr?.message}`,
        );
      }

      await this.prisma.imageQueueItem.update({
        where: { id: nextItem.id },
        data: {
          status: 'POSTED',
          facebookPostId: fbPostId,
          postedAt: now,
          megaUrl: null,
          discardedFromCloud: discarded,
          errorMessage: null,
        },
      });

      const currentPostedToday = campaign.lastPostedDatePkt === cycleKey ? campaign.postedToday : 0;
      const newPostedToday = currentPostedToday + 1;
      const nextRunAt = this.computeNextRunAt({
        isActive: campaign.isActive,
        postsPerDay: campaign.postsPerDay,
        intervalMinutes: campaign.intervalMinutes,
        startTimePkt: campaign.startTimePkt,
        customSlotsPkt: campaign.customSlotsPkt,
        postedToday: newPostedToday,
        lastPostedDatePkt: cycleKey,
        lastPostedAt: now,
        previousScheduledAt: campaign.nextRunAt,
        now,
      });

      await this.prisma.imageCampaign.update({
        where: { id: campaign.id },
        data: {
          postedToday: newPostedToday,
          lastPostedDatePkt: cycleKey,
          lastPostedAt: now,
          nextRunAt,
          lastError: null,
        },
      });

      await this.logsService.log(
        'INFO',
        `[Image AutoPost] Posted #${nextItem.sequenceNo} (${nextItem.originalFilename}) to ${campaign.facebookPage.name} (${newPostedToday}/${campaign.postsPerDay} today)`,
        { facebookPostId: fbPostId, pageId: campaign.facebookPageId },
        campaign.userId,
      );

      return {
        posted: true,
        itemId: nextItem.id,
        sequenceNo: nextItem.sequenceNo,
        originalFilename: nextItem.originalFilename,
        facebookPostId: fbPostId,
        discardedFromCloud: discarded,
        postedToday: newPostedToday,
        postsPerDay: campaign.postsPerDay,
        nextRunAt,
      };
    } catch (err: any) {
      const errMsg = (err?.message || 'Image publish failed').toString().slice(0, 500);
      await this.prisma.imageQueueItem.update({
        where: { id: nextItem.id },
        data: {
          status: 'FAILED',
          errorMessage: errMsg,
        },
      });

      const backoffNextRun = new Date(
        Date.now() + Math.min(campaign.intervalMinutes, 10) * 60 * 1000,
      );
      await this.prisma.imageCampaign.update({
        where: { id: campaign.id },
        data: {
          lastError: errMsg,
          nextRunAt: campaign.isActive ? backoffNextRun : null,
        },
      });

      await this.logsService.log(
        'ERROR',
        `[Image AutoPost] Failed #${nextItem.sequenceNo} (${nextItem.originalFilename}) on ${campaign.facebookPage.name}: ${errMsg}`,
        { pageId: campaign.facebookPageId },
        campaign.userId,
      );

      if (isManual) {
        throw new BadRequestException(errMsg);
      }
      return { posted: false, reason: errMsg };
    } finally {
      if (tempFilePath && fs.existsSync(tempFilePath)) {
        try {
          fs.unlinkSync(tempFilePath);
        } catch {}
      }
    }
  }

  private async resolveUserMegaCredentials(user: any): Promise<{ megaEmail?: string; megaPassword?: string }> {
    const dbUser = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, role: true, megaEmail: true, megaPassword: true },
    });
    if (!dbUser) {
      throw new ForbiddenException('User not found.');
    }
    if (dbUser.megaEmail && dbUser.megaPassword) {
      return { megaEmail: dbUser.megaEmail, megaPassword: dbUser.megaPassword };
    }
    if (dbUser.role === 'ADMIN') {
      return {};
    }
    throw new ForbiddenException('No custom MEGA account configured for this user.');
  }

  async getMegaStorageStatus(user: any) {
    const creds = await this.resolveUserMegaCredentials(user);
    return this.megaService.getQuotaAndSummary(creds.megaEmail, creds.megaPassword);
  }

  async cleanupMegaStorage(user: any) {
    const creds = await this.resolveUserMegaCredentials(user);
    const res = await this.megaService.cleanupVideosAndTrash(creds.megaEmail, creds.megaPassword);

    // Clear stale unposted Aug/legacy MEGA_CLOUD Video rows (zero UploadHistory) so SyncService won't retry dead URLs
    const deletedDbVideos = await this.prisma.video.deleteMany({
      where: {
        url: { contains: 'mega.nz' },
        uploads: { none: {} },
        source: { platform: 'MEGA_CLOUD' },
      },
    });

    await this.logsService.log(
      'INFO',
      `[MEGA Cleanup] Manual cleanup freed ${(res.freedBytes / 1024 ** 3).toFixed(2)} GB (deleted ${res.deletedVideoFiles} videos, ${res.deletedTrashItems} trash items; protected ${res.protectedImageQueueFiles} Image AutoPost files)`,
      { freedBytes: res.freedBytes, deletedStaleDbVideos: deletedDbVideos.count },
      user.id,
    );

    return {
      ...res,
      deletedStaleDbVideos: deletedDbVideos.count,
    };
  }

  async backfillAiLabels(user: any, params?: { campaignId?: string; daysBack?: number }) {
    const pages = await this.getAccessiblePages(user);
    const accessiblePageIds = pages.map((p) => p.id);
    if (accessiblePageIds.length === 0) {
      return { total: 0, succeeded: 0, failed: 0 };
    }

    const daysBack = Math.min(90, Math.max(1, Math.round(Number(params?.daysBack) || 14)));
    const since = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);

    if (params?.campaignId) {
      await this.assertCampaignAccess(params.campaignId, user);
    }

    const items = await this.prisma.imageQueueItem.findMany({
      where: {
        facebookPageId: { in: accessiblePageIds },
        status: 'POSTED',
        facebookPostId: { not: null },
        OR: [{ postedAt: { gte: since } }, { updatedAt: { gte: since } }],
        ...(params?.campaignId
          ? { campaignId: params.campaignId }
          : { campaign: { isAiGenerated: true } }),
      },
      include: {
        campaign: {
          include: {
            facebookPage: true,
          },
        },
      },
      orderBy: { postedAt: 'desc' },
    });

    let succeeded = 0;
    let failed = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const postId = item.facebookPostId;
      const accessToken = item.campaign?.facebookPage?.accessToken;
      if (!postId || !accessToken) {
        failed++;
        continue;
      }

      const ok = await this.facebookService.markPostAsAiGenerated(postId, accessToken);
      if (ok) succeeded++;
      else failed++;

      if (i < items.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }

    if (items.length > 0) {
      await this.logsService.log(
        'INFO',
        `[Image AutoPost] Backfilled Meta AI info label: ${succeeded}/${items.length} past post(s) succeeded`,
        { campaignId: params?.campaignId || null, daysBack, total: items.length, succeeded, failed },
        user.id,
      );
    }

    return { total: items.length, succeeded, failed };
  }

  private async runOneTimeMegaVideoPurge() {
    const markerPrefix = '[MEGA Cleanup] One-time bulk video purge';
    const alreadyDone = await this.prisma.log.findFirst({
      where: { message: { startsWith: markerPrefix } },
      select: { id: true },
    });
    if (alreadyDone) return;

    if (!process.env.MEGA_EMAIL || !process.env.MEGA_PASSWORD) {
      await this.logsService.log(
        'WARN',
        '[MEGA Cleanup] Skipped startup purge: MEGA_EMAIL/MEGA_PASSWORD env vars not set on this process.',
      );
      return;
    }

    try {
      this.logger.log('Running one-time MEGA video & Rubbish Bin purge (preserving AutoPost_ImageQueue_*)...');
      const res = await this.megaService.cleanupVideosAndTrash();

      const deletedDbVideos = await this.prisma.video.deleteMany({
        where: {
          url: { contains: 'mega.nz' },
          uploads: { none: {} },
          source: { platform: 'MEGA_CLOUD' },
        },
      });

      const freedGb = (res.freedBytes / 1024 ** 3).toFixed(2);
      const freeGb = (res.spaceFreeBytes / 1024 ** 3).toFixed(2);
      const totalGb = (res.spaceTotalBytes / 1024 ** 3).toFixed(2);

      await this.logsService.log(
        'INFO',
        `${markerPrefix} completed: deleted ${res.deletedVideoFiles} video(s) + ${res.deletedTrashItems} trash item(s), freed ${freedGb} GB (Free: ${freeGb} GB / ${totalGb} GB, Protected ImageQueue files: ${res.protectedImageQueueFiles}, Cleaned stale DB rows: ${deletedDbVideos.count})`,
        res,
      );
    } catch (err: any) {
      await this.logsService.log(
        'ERROR',
        `[MEGA Cleanup] One-time purge failed: ${err?.message || err}`,
      );
    }
  }
}
