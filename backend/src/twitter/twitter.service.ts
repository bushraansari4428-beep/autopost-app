import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FacebookService } from '../facebook/facebook.service';
import { LogsService } from '../logs/logs.service';
import {
  ParsedTweet,
  XAuthRequiredError,
  XEmptyResponseError,
  XRateLimitError,
  XScraperService,
} from './x-scraper.service';

interface UserRuntimeState {
  state: 'stopped' | 'running' | 'sleeping' | 'cooldown';
  currentAccount: string;
  nextCheckAt: number | null;
  busy: boolean;
}

@Injectable()
export class TwitterService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TwitterService.name);
  private pollTimer: NodeJS.Timeout | null = null;
  private readonly runtimeByUser = new Map<string, UserRuntimeState>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly facebookService: FacebookService,
    private readonly logsService: LogsService,
    private readonly xScraper: XScraperService,
  ) {}

  onModuleInit() {
    if (process.env.GITHUB_ACTIONS !== 'true' && process.env.IS_WORKER !== 'true') {
      this.logger.log('X-to-FB 24/7 Monitor initialized (15s scheduler tick)');
      // Clear any historical stale-route foreign-key error banners stuck on accounts
      this.prisma.twitterAccount
        .updateMany({
          where: {
            status: 'error',
            errorMessage: { contains: 'TwitterPostHistory_routeId_fkey' },
          },
          data: { status: 'pending', errorMessage: null },
        })
        .catch(() => {});
      this.pollTimer = setInterval(() => {
        this.tickAllUsers().catch((err) =>
          this.logger.error(`X-to-FB scheduler error: ${err?.message || err}`),
        );
      }, 15000);
      // Warm check shortly after boot
      setTimeout(() => {
        this.tickAllUsers().catch(() => {});
      }, 8000);
    }
  }

  onModuleDestroy() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private getRuntime(userId: string): UserRuntimeState {
    let rt = this.runtimeByUser.get(userId);
    if (!rt) {
      rt = { state: 'stopped', currentAccount: '', nextCheckAt: null, busy: false };
      this.runtimeByUser.set(userId, rt);
    }
    return rt;
  }

  private async ensureConfig(userId: string) {
    let cfg = await this.prisma.twitterConfig.findUnique({ where: { userId } });
    if (!cfg) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { role: true },
      });
      // Only seed default .env TWITTER_COOKIE for ADMIN, never leak Admin's X cookie to other users
      const envCookie = user?.role === 'ADMIN' ? (process.env.TWITTER_COOKIE || '') : '';
      const parsed = envCookie ? this.xScraper.parseCookieInput(envCookie) : null;
      cfg = await this.prisma.twitterConfig.create({
        data: {
          userId,
          cookieHeader: parsed?.hasAuthToken ? parsed.cookieHeader : null,
          sessionValid: Boolean(parsed?.hasAuthToken && parsed?.ct0),
          engineRunning: false,
        },
      });
    }
    return cfg;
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

  private async assertPageAccess(user: any, facebookPageId: string) {
    const pages = await this.getAccessiblePages(user);
    const found = pages.find((p) => p.id === facebookPageId);
    if (!found) {
      throw new NotFoundException('Facebook page not found or access denied.');
    }
    return found;
  }

  private sanitizeConfig(cfg: any, rt: UserRuntimeState) {
    const now = Date.now();
    const cooldownUntilMs = cfg.cooldownUntil ? new Date(cfg.cooldownUntil).getTime() : null;
    const cooldownRemainingSec =
      cooldownUntilMs && cooldownUntilMs > now ? Math.ceil((cooldownUntilMs - now) / 1000) : null;
    const nextCheckInSec =
      rt.nextCheckAt && rt.nextCheckAt > now ? Math.ceil((rt.nextCheckAt - now) / 1000) : null;

    let effectiveState = cfg.engineRunning ? rt.state : 'stopped';
    if (cfg.engineRunning && cooldownRemainingSec) {
      effectiveState = 'cooldown';
    } else if (cfg.engineRunning && effectiveState === 'stopped') {
      effectiveState = 'sleeping';
    }

    const parsed = cfg.cookieHeader ? this.xScraper.parseCookieInput(cfg.cookieHeader) : null;

    return {
      id: cfg.id,
      sessionValid: Boolean(cfg.sessionValid && parsed?.hasAuthToken && parsed?.ct0),
      hasSession: Boolean(parsed?.hasAuthToken && parsed?.ct0),
      engineRunning: cfg.engineRunning,
      minCycleSec: cfg.minCycleSec,
      maxCycleSec: cfg.maxCycleSec,
      minAccountGapSec: cfg.minAccountGapSec,
      maxAccountGapSec: cfg.maxAccountGapSec,
      postGapSec: cfg.postGapSec ?? 120,
      ignoreRetweets: cfg.ignoreRetweets,
      ignoreReplies: cfg.ignoreReplies,
      ignoreQuotes: cfg.ignoreQuotes,
      stripTcoLinks: cfg.stripTcoLinks,
      requireImages: cfg.requireImages,
      includeVideos: cfg.includeVideos ?? true,
      stripVideoMetadata: cfg.stripVideoMetadata ?? true,
      cooldownRemainingSec,
      cooldownReason: cooldownRemainingSec ? cfg.cooldownReason || '' : '',
      workerState: effectiveState,
      currentAccount: rt.currentAccount,
      nextCheckInSec,
    };
  }

  async getOverview(user: any) {
    const cfg = await this.ensureConfig(user.id);
    const rt = this.getRuntime(user.id);

    const [accounts, pages, recentPosts, counts] = await Promise.all([
      this.prisma.twitterAccount.findMany({
        where: { userId: user.id },
        include: {
          routes: {
            include: {
              facebookPage: {
                select: { id: true, pageId: true, name: true, status: true },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.getAccessiblePages(user),
      this.prisma.twitterPostHistory.findMany({
        where: { route: { twitterAccount: { userId: user.id } } },
        orderBy: { createdAt: 'desc' },
        take: 60,
      }),
      this.prisma.twitterPostHistory.groupBy({
        by: ['status'],
        where: { route: { twitterAccount: { userId: user.id } } },
        _count: { status: true },
      }),
    ]);

    const statusTotals: Record<string, number> = {};
    for (const row of counts) {
      statusTotals[row.status] = row._count.status;
    }

    return {
      config: this.sanitizeConfig(cfg, rt),
      accounts,
      pages: pages.map((p) => ({
        id: p.id,
        pageId: p.pageId,
        name: p.name,
        status: p.status,
      })),
      history: recentPosts,
      stats: {
        accounts: accounts.length,
        activeRoutes: accounts.reduce(
          (sum, acc) => sum + acc.routes.filter((r) => r.isActive).length,
          0,
        ),
        posted: statusTotals['posted'] || 0,
        failed: statusTotals['failed'] || 0,
        seeded: statusTotals['seeded'] || 0,
      },
    };
  }

  async updateSettings(userId: string, body: any) {
    const cfg = await this.ensureConfig(userId);
    const rt = this.getRuntime(userId);

    const data: any = {};
    if (typeof body.engineRunning === 'boolean') {
      data.engineRunning = body.engineRunning;
      if (body.engineRunning) {
        rt.nextCheckAt = Date.now() + 2000;
        rt.state = 'sleeping';
        data.cooldownUntil = null;
        data.cooldownReason = null;
        data.consecutiveBlocks = 0;
      } else {
        rt.nextCheckAt = null;
        rt.state = 'stopped';
      }
    }

    const intFields = ['minCycleSec', 'maxCycleSec', 'minAccountGapSec', 'maxAccountGapSec', 'postGapSec'] as const;
    for (const f of intFields) {
      if (body[f] !== undefined) {
        const val = parseInt(String(body[f]), 10);
        const minAllowed = f === 'postGapSec' ? 10 : 30;
        if (!Number.isNaN(val) && val >= minAllowed) {
          data[f] = val;
        }
      }
    }
    if (data.minCycleSec && data.maxCycleSec && data.maxCycleSec < data.minCycleSec) {
      data.maxCycleSec = data.minCycleSec;
    }
    if (data.minAccountGapSec && data.maxAccountGapSec && data.maxAccountGapSec < data.minAccountGapSec) {
      data.maxAccountGapSec = data.minAccountGapSec;
    }

    const boolFields = [
      'ignoreRetweets',
      'ignoreReplies',
      'ignoreQuotes',
      'stripTcoLinks',
      'requireImages',
      'includeVideos',
      'stripVideoMetadata',
    ] as const;
    for (const f of boolFields) {
      if (typeof body[f] === 'boolean') {
        data[f] = body[f];
      }
    }

    const updated = await this.prisma.twitterConfig.update({
      where: { id: cfg.id },
      data,
    });

    return this.sanitizeConfig(updated, rt);
  }

  async updateSessionCookies(userId: string, rawCookies: string) {
    const cfg = await this.ensureConfig(userId);
    const parsed = this.xScraper.parseCookieInput(rawCookies);
    if (!parsed.hasAuthToken || !parsed.ct0) {
      throw new BadRequestException('Cookies must include both auth_token and ct0.');
    }

    const updated = await this.prisma.twitterConfig.update({
      where: { id: cfg.id },
      data: {
        cookieHeader: parsed.cookieHeader,
        sessionValid: true,
        cooldownUntil: null,
        cooldownReason: null,
        consecutiveBlocks: 0,
      },
    });

    const rt = this.getRuntime(userId);
    if (updated.engineRunning) {
      rt.nextCheckAt = Date.now() + 2000;
    }
    await this.logsService.log('INFO', 'X session cookies updated and verified.');
    return this.sanitizeConfig(updated, rt);
  }

  async addAccount(user: any, body: { username: string; facebookPageId?: string; appendHashtags?: boolean; defaultHashtags?: string }) {
    let normalized: { username: string; profileUrl: string };
    try {
      normalized = this.xScraper.normalizeXInput(body.username);
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }

    let account = await this.prisma.twitterAccount.findUnique({
      where: { userId_username: { userId: user.id, username: normalized.username } },
    });

    if (!account) {
      account = await this.prisma.twitterAccount.create({
        data: {
          userId: user.id,
          username: normalized.username,
          profileUrl: normalized.profileUrl,
          isActive: true,
          status: 'pending',
        },
      });
    }

    if (body.facebookPageId) {
      await this.assertPageAccess(user, body.facebookPageId);
      await this.prisma.twitterPageRoute.upsert({
        where: {
          twitterAccountId_facebookPageId: {
            twitterAccountId: account.id,
            facebookPageId: body.facebookPageId,
          },
        },
        update: {
          isActive: true,
          appendHashtags: Boolean(body.appendHashtags),
          defaultHashtags: body.defaultHashtags?.trim() || null,
        },
        create: {
          twitterAccountId: account.id,
          facebookPageId: body.facebookPageId,
          isActive: true,
          isSeeded: false,
          appendHashtags: Boolean(body.appendHashtags),
          defaultHashtags: body.defaultHashtags?.trim() || null,
        },
      });
    }

    return this.prisma.twitterAccount.findUnique({
      where: { id: account.id },
      include: {
        routes: {
          include: {
            facebookPage: { select: { id: true, pageId: true, name: true, status: true } },
          },
        },
      },
    });
  }

  async updateAccount(userId: string, accountId: string, body: { isActive?: boolean }) {
    const acc = await this.prisma.twitterAccount.findFirst({
      where: { id: accountId, userId },
    });
    if (!acc) throw new NotFoundException('X account not found.');

    return this.prisma.twitterAccount.update({
      where: { id: acc.id },
      data: {
        ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
      },
    });
  }

  async deleteAccount(userId: string, accountId: string) {
    const acc = await this.prisma.twitterAccount.findFirst({
      where: { id: accountId, userId },
    });
    if (!acc) throw new NotFoundException('X account not found.');
    await this.prisma.twitterAccount.delete({ where: { id: acc.id } });
    return { deleted: true };
  }

  async addOrUpdateRoute(
    user: any,
    accountId: string,
    body: { facebookPageId: string; appendHashtags?: boolean; defaultHashtags?: string; isActive?: boolean },
  ) {
    const acc = await this.prisma.twitterAccount.findFirst({
      where: { id: accountId, userId: user.id },
    });
    if (!acc) throw new NotFoundException('X account not found.');
    await this.assertPageAccess(user, body.facebookPageId);

    return this.prisma.twitterPageRoute.upsert({
      where: {
        twitterAccountId_facebookPageId: {
          twitterAccountId: acc.id,
          facebookPageId: body.facebookPageId,
        },
      },
      update: {
        ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
        ...(typeof body.appendHashtags === 'boolean' ? { appendHashtags: body.appendHashtags } : {}),
        ...(body.defaultHashtags !== undefined ? { defaultHashtags: body.defaultHashtags.trim() || null } : {}),
      },
      create: {
        twitterAccountId: acc.id,
        facebookPageId: body.facebookPageId,
        isActive: body.isActive ?? true,
        isSeeded: false,
        appendHashtags: Boolean(body.appendHashtags),
        defaultHashtags: body.defaultHashtags?.trim() || null,
      },
      include: {
        facebookPage: { select: { id: true, pageId: true, name: true, status: true } },
      },
    });
  }

  async updateRoute(
    userId: string,
    routeId: string,
    body: { isActive?: boolean; appendHashtags?: boolean; defaultHashtags?: string },
  ) {
    const route = await this.prisma.twitterPageRoute.findFirst({
      where: { id: routeId, twitterAccount: { userId } },
    });
    if (!route) throw new NotFoundException('Route not found.');

    return this.prisma.twitterPageRoute.update({
      where: { id: route.id },
      data: {
        ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
        ...(typeof body.appendHashtags === 'boolean' ? { appendHashtags: body.appendHashtags } : {}),
        ...(body.defaultHashtags !== undefined ? { defaultHashtags: body.defaultHashtags.trim() || null } : {}),
      },
    });
  }

  async deleteRoute(userId: string, routeId: string) {
    const route = await this.prisma.twitterPageRoute.findFirst({
      where: { id: routeId, twitterAccount: { userId } },
    });
    if (!route) throw new NotFoundException('Route not found.');
    await this.prisma.twitterPageRoute.delete({ where: { id: route.id } });

    const remainingActive = await this.prisma.twitterPageRoute.count({
      where: { twitterAccountId: route.twitterAccountId, isActive: true },
    });
    if (remainingActive === 0) {
      await this.prisma.twitterAccount.updateMany({
        where: {
          id: route.twitterAccountId,
          status: 'error',
          errorMessage: { contains: 'TwitterPostHistory_routeId_fkey' },
        },
        data: { status: 'pending', errorMessage: null },
      });
    }
    return { deleted: true };
  }

  async triggerManualCheck(userId: string, accountId: string) {
    const cfg = await this.ensureConfig(userId);
    if (!cfg.cookieHeader) {
      throw new BadRequestException('X session cookies not configured.');
    }

    const account = await this.prisma.twitterAccount.findFirst({
      where: { id: accountId, userId },
      include: {
        routes: {
          include: { facebookPage: true },
        },
      },
    });
    if (!account) throw new NotFoundException('X account not found.');

    const activeRoutes = account.routes.filter(
      (r) => r.isActive && r.facebookPage.status === 'ACTIVE',
    );
    if (activeRoutes.length === 0) {
      throw new BadRequestException(`@${account.username} has no active Facebook Page route.`);
    }

    const rt = this.getRuntime(userId);
    if (rt.busy) {
      throw new BadRequestException('Sync already in progress. Try again in a moment.');
    }

    rt.busy = true;
    rt.state = 'running';
    rt.currentAccount = account.username;
    try {
      const summary = await this.processAccount(account, activeRoutes, cfg);
      await this.prisma.twitterConfig.update({
        where: { id: cfg.id },
        data: { cooldownUntil: null, cooldownReason: null, consecutiveBlocks: 0, sessionValid: true },
      });
      return summary;
    } finally {
      rt.busy = false;
      rt.currentAccount = '';
      rt.state = cfg.engineRunning ? 'sleeping' : 'stopped';
    }
  }

  async retryFailedPost(userId: string, historyId: string) {
    const row = await this.prisma.twitterPostHistory.findFirst({
      where: { id: historyId, route: { twitterAccount: { userId } } },
      include: { route: { include: { facebookPage: true } } },
    });
    if (!row) throw new NotFoundException('Post history item not found.');
    if (row.status !== 'failed') {
      throw new BadRequestException('Only failed posts can be retried.');
    }

    const cfg = await this.ensureConfig(userId);
    const imageUrls = Array.isArray(row.imageUrls) ? (row.imageUrls as string[]) : [];
    const page = row.route.facebookPage;
    if (!page || page.status !== 'ACTIVE') {
      throw new BadRequestException('Linked Facebook page is inactive or missing.');
    }

    try {
      let fbPostId = '';
      if (row.videoUrl) {
        const videoBuffer = await this.xScraper.downloadAndStripVideo(
          row.videoUrl,
          cfg.stripVideoMetadata ?? true,
        );
        const res = await this.facebookService.uploadVideoBuffer(
          page.pageId,
          page.accessToken,
          videoBuffer,
          row.caption || '',
        );
        fbPostId = res.id;
      } else if (imageUrls.length > 0) {
        const images = await this.xScraper.downloadTweetImages(imageUrls);
        const res = await this.facebookService.uploadMultiplePhotos(
          page.pageId,
          page.accessToken,
          images,
          row.caption || '',
        );
        fbPostId = res.post_id || res.id;
      } else if (row.caption && row.caption.trim()) {
        const res = await this.facebookService.publishTextPost(
          page.pageId,
          page.accessToken,
          row.caption,
        );
        fbPostId = res.id;
      } else {
        throw new BadRequestException('Nothing to retry (no media URLs or caption saved).');
      }

      const updated = await this.prisma.twitterPostHistory.update({
        where: { id: row.id },
        data: { status: 'posted', fbPostId, errorMessage: null },
      });
      await this.logsService.log(
        'INFO',
        `X2FB Retry OK: @${row.twitterUsername} tweet ${row.tweetId} -> ${page.name}`,
      );
      return updated;
    } catch (err: any) {
      await this.prisma.twitterPostHistory.update({
        where: { id: row.id },
        data: { errorMessage: err?.message || String(err) },
      });
      throw new BadRequestException(err?.message || 'Retry failed');
    }
  }

  private buildFinalCaption(cleanedText: string, defaultHashtags?: string | null, appendHashtags = false): string {
    const base = (cleanedText || '').trim();
    if (!base) return '';
    const tags = (defaultHashtags || '').trim();
    if (appendHashtags && tags) {
      return `${base}\n\n${tags}`;
    }
    return base;
  }

  private async tickAllUsers() {
    const configs = await this.prisma.twitterConfig.findMany({
      where: { engineRunning: true },
    });

    for (const cfg of configs) {
      const rt = this.getRuntime(cfg.userId);
      if (rt.busy) continue;

      const now = Date.now();
      if (cfg.cooldownUntil && new Date(cfg.cooldownUntil).getTime() > now) {
        rt.state = 'cooldown';
        rt.nextCheckAt = new Date(cfg.cooldownUntil).getTime();
        continue;
      }
      if (rt.nextCheckAt && rt.nextCheckAt > now) {
        rt.state = 'sleeping';
        continue;
      }
      if (!cfg.cookieHeader) {
        rt.state = 'stopped';
        continue;
      }

      // Run user cycle asynchronously without blocking other users
      this.runUserCycle(cfg).catch((err) =>
        this.logger.error(`User ${cfg.userId} X cycle error: ${err?.message || err}`),
      );
    }
  }

  private randomInt(min: number, max: number): number {
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    return Math.floor(Math.random() * (hi - lo + 1)) + lo;
  }

  private async runUserCycle(cfg: any) {
    const rt = this.getRuntime(cfg.userId);
    if (rt.busy) return;
    rt.busy = true;
    rt.state = 'running';
    rt.nextCheckAt = null;

    try {
      const accounts = await this.prisma.twitterAccount.findMany({
        where: { userId: cfg.userId, isActive: true },
        include: {
          routes: {
            where: { isActive: true },
            include: { facebookPage: true },
          },
        },
        orderBy: { lastCheckedAt: 'asc' },
      });

      const activeAccounts = accounts.filter((a) =>
        a.routes.some((r) => r.isActive && r.facebookPage.status === 'ACTIVE'),
      );

      if (activeAccounts.length === 0) {
        rt.state = 'sleeping';
        rt.nextCheckAt = Date.now() + 60000;
        return;
      }

      for (let i = 0; i < activeAccounts.length; i++) {
        const latestCfg = await this.prisma.twitterConfig.findUnique({ where: { id: cfg.id } });
        if (!latestCfg?.engineRunning || !latestCfg.cookieHeader) break;

        const seedAccount = activeAccounts[i];
        // Re-fetch account & active routes right before processing so routes deleted during sleep gaps are never used
        const account = await this.prisma.twitterAccount.findUnique({
          where: { id: seedAccount.id },
          include: {
            routes: {
              where: { isActive: true },
              include: { facebookPage: true },
            },
          },
        });
        if (!account || !account.isActive) continue;

        const activeRoutes = account.routes.filter(
          (r) => r.isActive && r.facebookPage?.status === 'ACTIVE',
        );
        if (activeRoutes.length === 0) {
          if (account.status === 'error' && account.errorMessage?.includes('TwitterPostHistory_routeId_fkey')) {
            await this.prisma.twitterAccount.update({
              where: { id: account.id },
              data: { status: 'pending', errorMessage: null },
            });
          }
          continue;
        }
        rt.currentAccount = account.username;

        try {
          await this.processAccount(account, activeRoutes, latestCfg);
          await this.prisma.twitterConfig.update({
            where: { id: cfg.id },
            data: { consecutiveBlocks: 0, cooldownUntil: null, cooldownReason: null, sessionValid: true },
          });
        } catch (err: any) {
          if (
            err instanceof XRateLimitError ||
            err instanceof XAuthRequiredError ||
            err instanceof XEmptyResponseError
          ) {
            const blocks = (latestCfg.consecutiveBlocks || 0) + 1;
            const cooldownSec = Math.min(1800, 900 + (blocks - 1) * 450);
            const until = new Date(Date.now() + cooldownSec * 1000);
            await this.prisma.twitterConfig.update({
              where: { id: cfg.id },
              data: {
                consecutiveBlocks: blocks,
                cooldownUntil: until,
                cooldownReason: err.message,
                ...(err instanceof XAuthRequiredError ? { sessionValid: false } : {}),
              },
            });
            await this.prisma.twitterAccount.update({
              where: { id: account.id },
              data: {
                lastCheckedAt: new Date(),
                status: err instanceof XAuthRequiredError ? 'auth_required' : 'cooldown',
                errorMessage: err.message,
              },
            });
            await this.logsService.log('WARN', `X2FB Cooldown (${Math.round(cooldownSec / 60)}m): ${err.message}`);
            rt.state = 'cooldown';
            rt.nextCheckAt = until.getTime();
            return;
          }

          await this.prisma.twitterAccount.update({
            where: { id: account.id },
            data: {
              lastCheckedAt: new Date(),
              status: 'error',
              errorMessage: err?.message || String(err),
            },
          });
          await this.logsService.log('ERROR', `X2FB @${account.username}: ${err?.message || err}`);
        } finally {
          rt.currentAccount = '';
        }

        if (i < activeAccounts.length - 1) {
          const gapSec = this.randomInt(
            latestCfg.minAccountGapSec || 600,
            latestCfg.maxAccountGapSec || 700,
          );
          await new Promise((resolve) => setTimeout(resolve, Math.min(gapSec, 900) * 1000));
        }
      }

      const freshCfg = await this.prisma.twitterConfig.findUnique({ where: { id: cfg.id } });
      const cycleSec = this.randomInt(
        freshCfg?.minCycleSec || 600,
        freshCfg?.maxCycleSec || 700,
      );
      rt.state = freshCfg?.engineRunning ? 'sleeping' : 'stopped';
      rt.nextCheckAt = freshCfg?.engineRunning ? Date.now() + cycleSec * 1000 : null;
    } finally {
      rt.busy = false;
      rt.currentAccount = '';
    }
  }

  /**
   * Persist history rows while guarding against routes deleted concurrently (FK P2003).
   */
  private async safeCreateHistoryMany(rows: any[]): Promise<number> {
    if (!rows || rows.length === 0) return 0;
    const routeIds = Array.from(new Set(rows.map((r) => r.routeId).filter(Boolean)));
    const existingRoutes = await this.prisma.twitterPageRoute.findMany({
      where: { id: { in: routeIds } },
      select: { id: true },
    });
    const validIds = new Set(existingRoutes.map((r) => r.id));
    const filtered = rows.filter((r) => validIds.has(r.routeId));
    if (filtered.length === 0) return 0;

    try {
      const result = await this.prisma.twitterPostHistory.createMany({
        data: filtered,
        skipDuplicates: true,
      });
      return result.count;
    } catch (err: any) {
      if (err?.code === 'P2003') {
        this.logger.warn('Skipped twitterPostHistory.createMany for concurrently deleted route.');
        return 0;
      }
      throw err;
    }
  }

  private async safeCreateHistory(data: any): Promise<void> {
    try {
      await this.prisma.twitterPostHistory.create({ data });
    } catch (err: any) {
      if (err?.code === 'P2003' || err?.code === 'P2002') {
        this.logger.warn(`Skipped twitterPostHistory.create (${err.code}) for route ${data?.routeId}`);
        return;
      }
      throw err;
    }
  }

  private async processAccount(account: any, activeRoutes: any[], cfg: any) {
    const { tweets, xUserId } = await this.xScraper.fetchAccountTweets({
      username: account.username,
      cookieHeader: cfg.cookieHeader,
      cachedRestId: account.xUserId,
      stripTcoLinks: cfg.stripTcoLinks,
    });

    if (xUserId && xUserId !== account.xUserId) {
      await this.prisma.twitterAccount.update({
        where: { id: account.id },
        data: { xUserId },
      });
    }

    // Re-verify routes still exist & remain active after the network scrape
    const liveRoutes = await this.prisma.twitterPageRoute.findMany({
      where: {
        id: { in: activeRoutes.map((r) => r.id) },
        isActive: true,
        facebookPage: { status: 'ACTIVE' },
      },
      include: { facebookPage: true },
    });

    if (liveRoutes.length === 0) {
      return { seeded: 0, newTweets: 0, posted: 0, skipped: 0, failed: 0 };
    }

    const unseededRoutes = liveRoutes.filter((r) => !r.isSeeded);
    const seededRoutes = liveRoutes.filter((r) => r.isSeeded);

    let totalSeeded = 0;
    for (const route of unseededRoutes) {
      if (tweets.length > 0) {
        totalSeeded += await this.safeCreateHistoryMany(
          tweets.map((t) => ({
            routeId: route.id,
            facebookPageId: route.facebookPageId,
            twitterUsername: account.username,
            fbPageName: route.facebookPage.name,
            tweetId: t.tweetId,
            caption: t.cleanedText.slice(0, 500),
            imageCount: t.imageUrls.length,
            imageUrls: t.imageUrls,
            videoUrl: t.videoUrls[0] || null,
            status: 'seeded',
            errorMessage: 'Initial baseline seed',
          })),
        );
      }
      await this.prisma.twitterPageRoute.updateMany({
        where: { id: route.id },
        data: { isSeeded: true },
      });
      await this.logsService.log(
        'INFO',
        `X2FB Seeded @${account.username} -> ${route.facebookPage.name} (${tweets.length} existing tweets)`,
      );
    }

    let posted = 0;
    let skipped = 0;
    let failed = 0;
    let newTweets = 0;

    if (seededRoutes.length > 0 && tweets.length > 0) {
      const existingRows = await this.prisma.twitterPostHistory.findMany({
        where: {
          tweetId: { in: tweets.map((t) => t.tweetId) },
          facebookPageId: { in: seededRoutes.map((r) => r.facebookPageId) },
        },
        select: { tweetId: true, facebookPageId: true },
      });
      const existingSet = new Set(existingRows.map((r) => `${r.tweetId}:${r.facebookPageId}`));

      for (let tIdx = 0; tIdx < tweets.length; tIdx++) {
        const tweet = tweets[tIdx];
        const targetRoutes = seededRoutes.filter(
          (r) => !existingSet.has(`${tweet.tweetId}:${r.facebookPageId}`),
        );
        if (targetRoutes.length === 0) continue;

        newTweets++;
        const counts = await this.dispatchTweetToRoutes(account.username, tweet, targetRoutes, cfg);
        posted += counts.posted;
        skipped += counts.skipped;
        failed += counts.failed;

        // Sequence gap between consecutive actual Facebook uploads
        if (counts.posted > 0 && tIdx < tweets.length - 1) {
          const gapMs = Math.max(10, cfg.postGapSec ?? 120) * 1000;
          await new Promise((resolve) => setTimeout(resolve, gapMs));
        }
      }
    }

    await this.prisma.twitterAccount.update({
      where: { id: account.id },
      data: {
        lastCheckedAt: new Date(),
        status: 'ok',
        errorMessage: null,
      },
    });

    if (newTweets > 0) {
      await this.logsService.log(
        'INFO',
        `X2FB @${account.username}: ${newTweets} new tweet(s) -> ${posted} posted, ${skipped} skipped, ${failed} failed`,
      );
    }

    return {
      seeded: totalSeeded,
      newTweets,
      posted,
      skipped,
      failed,
    };
  }

  private async dispatchTweetToRoutes(
    username: string,
    tweet: ParsedTweet,
    targetRoutes: any[],
    cfg: any,
  ): Promise<{ posted: number; skipped: number; failed: number }> {
    let filterReason = '';
    if (cfg.ignoreRetweets && tweet.isRetweet) {
      filterReason = 'Retweet filtered';
    } else if (cfg.ignoreReplies && tweet.isReply) {
      filterReason = 'Reply filtered';
    } else if (cfg.ignoreQuotes && tweet.isQuote) {
      filterReason = 'Quote tweet filtered';
    }

    if (filterReason) {
      await this.safeCreateHistoryMany(
        targetRoutes.map((r) => ({
          routeId: r.id,
          facebookPageId: r.facebookPageId,
          twitterUsername: username,
          fbPageName: r.facebookPage.name,
          tweetId: tweet.tweetId,
          caption: tweet.cleanedText.slice(0, 500),
          imageCount: tweet.imageUrls.length,
          imageUrls: tweet.imageUrls,
          status: 'skipped_filtered',
          errorMessage: filterReason,
        })),
      );
      return { posted: 0, skipped: targetRoutes.length, failed: 0 };
    }

    const includeVideos = cfg.includeVideos !== false;
    const stripVideoMetadata = cfg.stripVideoMetadata !== false;
    const hasUsableVideo = includeVideos && tweet.videoUrls.length > 0;
    const hasUsableImages = tweet.imageUrls.length > 0;
    const primaryVideoUrl = hasUsableVideo ? tweet.videoUrls[0] : null;

    if (cfg.requireImages && !hasUsableImages && !hasUsableVideo) {
      const reason = tweet.hasNonPhotoMedia
        ? includeVideos
          ? 'Unsupported media (0 downloadable MP4/photo)'
          : 'Video/GIF skipped (Videos OFF)'
        : 'Text only (0 media)';
      await this.safeCreateHistoryMany(
        targetRoutes.map((r) => ({
          routeId: r.id,
          facebookPageId: r.facebookPageId,
          twitterUsername: username,
          fbPageName: r.facebookPage.name,
          tweetId: tweet.tweetId,
          caption: tweet.cleanedText.slice(0, 500),
          imageCount: 0,
          imageUrls: [],
          videoUrl: null,
          status: 'skipped_no_image',
          errorMessage: reason,
        })),
      );
      return { posted: 0, skipped: targetRoutes.length, failed: 0 };
    }

    let videoBuffer: Buffer | null = null;
    let images: Array<{ buffer: Buffer; filename: string }> = [];

    if (primaryVideoUrl) {
      try {
        videoBuffer = await this.xScraper.downloadAndStripVideo(primaryVideoUrl, stripVideoMetadata);
      } catch (dlErr: any) {
        await this.safeCreateHistoryMany(
          targetRoutes.map((r) => ({
            routeId: r.id,
            facebookPageId: r.facebookPageId,
            twitterUsername: username,
            fbPageName: r.facebookPage.name,
            tweetId: tweet.tweetId,
            caption: this.buildFinalCaption(tweet.cleanedText, r.defaultHashtags, r.appendHashtags),
            imageCount: tweet.imageUrls.length,
            imageUrls: tweet.imageUrls,
            videoUrl: primaryVideoUrl,
            status: 'failed',
            errorMessage: dlErr?.message || 'Video download/strip failed',
          })),
        );
        return { posted: 0, skipped: 0, failed: targetRoutes.length };
      }
    } else if (hasUsableImages) {
      try {
        images = await this.xScraper.downloadTweetImages(tweet.imageUrls);
      } catch (dlErr: any) {
        await this.safeCreateHistoryMany(
          targetRoutes.map((r) => ({
            routeId: r.id,
            facebookPageId: r.facebookPageId,
            twitterUsername: username,
            fbPageName: r.facebookPage.name,
            tweetId: tweet.tweetId,
            caption: this.buildFinalCaption(tweet.cleanedText, r.defaultHashtags, r.appendHashtags),
            imageCount: tweet.imageUrls.length,
            imageUrls: tweet.imageUrls,
            videoUrl: null,
            status: 'failed',
            errorMessage: dlErr?.message || 'Image download failed',
          })),
        );
        return { posted: 0, skipped: 0, failed: targetRoutes.length };
      }
    }

    let posted = 0;
    let failed = 0;

    for (const route of targetRoutes) {
      // Ensure route still exists before posting to Facebook
      const routeStillExists = await this.prisma.twitterPageRoute.findUnique({
        where: { id: route.id },
        select: { id: true, isActive: true },
      });
      if (!routeStillExists || !routeStillExists.isActive) continue;

      const page = route.facebookPage;
      const finalCaption = this.buildFinalCaption(
        tweet.cleanedText,
        route.defaultHashtags,
        route.appendHashtags,
      );

      if (!videoBuffer && images.length === 0 && !finalCaption) {
        await this.safeCreateHistory({
          routeId: route.id,
          facebookPageId: route.facebookPageId,
          twitterUsername: username,
          fbPageName: page.name,
          tweetId: tweet.tweetId,
          caption: '',
          imageCount: 0,
          imageUrls: [],
          videoUrl: null,
          status: 'skipped_no_image',
          errorMessage: 'Empty tweet',
        });
        continue;
      }

      try {
        let fbPostId = '';
        if (videoBuffer) {
          const res = await this.facebookService.uploadVideoBuffer(
            page.pageId,
            page.accessToken,
            videoBuffer,
            finalCaption,
          );
          fbPostId = res.id;
        } else if (images.length > 0) {
          const res = await this.facebookService.uploadMultiplePhotos(
            page.pageId,
            page.accessToken,
            images,
            finalCaption,
          );
          fbPostId = res.post_id || res.id;
        } else {
          const res = await this.facebookService.publishTextPost(
            page.pageId,
            page.accessToken,
            finalCaption,
          );
          fbPostId = res.id;
        }

        await this.safeCreateHistory({
          routeId: route.id,
          facebookPageId: route.facebookPageId,
          twitterUsername: username,
          fbPageName: page.name,
          tweetId: tweet.tweetId,
          caption: finalCaption,
          imageCount: images.length,
          imageUrls: tweet.imageUrls,
          videoUrl: primaryVideoUrl,
          status: 'posted',
          fbPostId,
        });
        posted++;
      } catch (pubErr: any) {
        await this.safeCreateHistory({
          routeId: route.id,
          facebookPageId: route.facebookPageId,
          twitterUsername: username,
          fbPageName: page.name,
          tweetId: tweet.tweetId,
          caption: finalCaption,
          imageCount: images.length,
          imageUrls: tweet.imageUrls,
          videoUrl: primaryVideoUrl,
          status: 'failed',
          errorMessage: pubErr?.message || String(pubErr),
        });
        failed++;
      }
    }

    return { posted, skipped: 0, failed };
  }
}
