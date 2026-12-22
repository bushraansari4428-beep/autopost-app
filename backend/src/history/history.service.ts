import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class HistoryService {
  constructor(private prisma: PrismaService) {}

  private getScope(user?: any) {
    if (!user?.id) {
      return { id: '__none__' };
    }
    if (user.role === 'ADMIN') {
      return { OR: [{ userId: user.id }, { userId: null }] };
    }
    return { userId: user.id };
  }

  async getStats(user?: any) {
    const notCloudQueue = {
      OR: [
        { facebookPostId: null },
        { facebookPostId: { not: 'MEGA_CLOUD_UPLOAD' } }
      ]
    };

    const scope = this.getScope(user);
    const userCondition = {
      OR: [
        { video: { source: scope } },
        { facebookPage: scope }
      ]
    };

    const baseWhere = {
      AND: [
        notCloudQueue,
        userCondition
      ]
    };

    const [completed, failed, processing, total, totalSources, connectedPages, activeCandidates] = await Promise.all([
      this.prisma.uploadHistory.count({
        where: {
          ...baseWhere,
          status: 'COMPLETED'
        }
      }),
      this.prisma.uploadHistory.count({
        where: {
          ...baseWhere,
          status: 'FAILED'
        }
      }),
      this.prisma.uploadHistory.count({
        where: {
          ...baseWhere,
          status: { in: ['PROCESSING', 'PENDING'] }
        }
      }),
      this.prisma.uploadHistory.count({
        where: baseWhere
      }),
      this.prisma.source.count({
        where: scope
      }),
      this.prisma.facebookPage.count({
        where: scope
      }),
      this.prisma.facebookPage.findMany({
        where: {
          AND: [scope, { status: 'ACTIVE' }]
        },
        select: {
          id: true,
          pageId: true,
          name: true,
          mappings: {
            where: {
              status: 'ACTIVE',
              source: { status: 'ACTIVE' }
            },
            select: {
              source: {
                select: { id: true, platform: true, name: true }
              }
            }
          },
          twitterRoutes: {
            where: {
              isActive: true,
              twitterAccount: { isActive: true }
            },
            select: {
              twitterAccount: {
                select: { username: true }
              }
            }
          },
          imageCampaign: {
            where: { isActive: true },
            select: {
              id: true,
              postsPerDay: true,
              _count: {
                select: {
                  items: { where: { status: 'PENDING' } }
                }
              }
            }
          }
        },
        orderBy: { name: 'asc' }
      })
    ]);

    const activeWorkingPages: any[] = [];
    let videoCount = 0;
    let imageCount = 0;
    let xCount = 0;

    for (const page of activeCandidates) {
      const pipelines: Array<{ type: 'VIDEO' | 'IMAGE' | 'X'; label: string; detail: string }> = [];

      for (const m of page.mappings || []) {
        if (!m.source) continue;
        if (m.source.platform === 'MEGA_CLOUD') {
          const pendingCloud = await this.prisma.video.count({
            where: {
              sourceId: m.source.id,
              uploads: {
                none: {
                  facebookPageId: page.id,
                  status: 'COMPLETED',
                  facebookPostId: { not: 'MEGA_CLOUD_UPLOAD' }
                }
              }
            }
          });
          if (pendingCloud > 0) {
            pipelines.push({ type: 'VIDEO', label: 'CLOUD', detail: `${pendingCloud} queued` });
          }
        } else {
          pipelines.push({
            type: 'VIDEO',
            label: m.source.platform,
            detail: m.source.name
          });
        }
      }

      if (page.imageCampaign && (page.imageCampaign._count?.items || 0) > 0) {
        pipelines.push({
          type: 'IMAGE',
          label: 'IMAGE',
          detail: `${page.imageCampaign.postsPerDay}/day`
        });
      }

      for (const route of page.twitterRoutes || []) {
        if (route.twitterAccount?.username) {
          pipelines.push({
            type: 'X',
            label: 'X',
            detail: `@${route.twitterAccount.username}`
          });
        }
      }

      if (pipelines.length > 0) {
        if (pipelines.some(p => p.type === 'VIDEO')) videoCount++;
        if (pipelines.some(p => p.type === 'IMAGE')) imageCount++;
        if (pipelines.some(p => p.type === 'X')) xCount++;

        activeWorkingPages.push({
          id: page.id,
          pageId: page.pageId,
          name: page.name,
          pipelines
        });
      }
    }

    return {
      completed,
      failed,
      processing,
      total,
      totalSources,
      connectedPages,
      activeWorkingPages,
      activePagesSummary: {
        totalActivePages: activeWorkingPages.length,
        videoCount,
        imageCount,
        xCount
      }
    };
  }

  findAll(user?: any, limit?: number) {
    const notCloudQueue = {
      OR: [
        { facebookPostId: null },
        { facebookPostId: { not: 'MEGA_CLOUD_UPLOAD' } }
      ]
    };

    const takeLimit = limit ? Math.min(Math.max(Number(limit), 1), 2000) : 500;
    const scope = this.getScope(user);

    return this.prisma.uploadHistory.findMany({
      where: {
        AND: [
          notCloudQueue,
          {
            OR: [
              { video: { source: scope } },
              { facebookPage: scope }
            ]
          }
        ]
      },
      take: takeLimit,
      include: {
        video: {
          include: {
            source: true
          }
        },
        facebookPage: true
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  async retry(id: string, user?: any) {
    const record = await this.prisma.uploadHistory.findUnique({
      where: { id },
      include: { video: { include: { source: true } }, facebookPage: true },
    });
    if (!record) {
      throw new NotFoundException('Upload history record not found.');
    }
    if (user) {
      const sourceUid = record.video?.source?.userId;
      const pageUid = record.facebookPage?.userId;
      const allowed = user.role === 'ADMIN'
        ? (!sourceUid || sourceUid === user.id || !pageUid || pageUid === user.id)
        : (sourceUid === user.id || pageUid === user.id);
      if (!allowed) {
        throw new ForbiddenException('You do not have permission to retry this upload.');
      }
    }

    return this.prisma.uploadHistory.update({
      where: { id },
      data: {
        status: 'PENDING',
        errorMessage: null,
      }
    });
  }

  async clearFailed(user?: any) {
    const scope = this.getScope(user);
    return this.prisma.uploadHistory.deleteMany({
      where: {
        status: 'FAILED',
        OR: [
          { video: { source: scope } },
          { facebookPage: scope }
        ]
      }
    });
  }
}
