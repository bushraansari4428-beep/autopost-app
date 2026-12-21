import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SyncService } from '../workers/sync.service';

@Injectable()
export class MappingsService {
  constructor(
    private prisma: PrismaService,
    private syncService: SyncService
  ) {}

  private canAccessRecord(recordUserId: string | null | undefined, user?: any): boolean {
    if (!user) return true;
    if (user.role === 'ADMIN') {
      return !recordUserId || recordUserId === user.id;
    }
    return recordUserId === user.id;
  }

  private async assertMappingOwnership(id: string, user?: any) {
    const mapping = await this.prisma.mapping.findUnique({
      where: { id },
      include: { source: true, facebookPage: true },
    });
    if (!mapping) {
      throw new NotFoundException('Mapping not found.');
    }
    if (user) {
      const ownsSource = this.canAccessRecord(mapping.source?.userId, user);
      const ownsPage = this.canAccessRecord(mapping.facebookPage?.userId, user);
      if (!ownsSource && !ownsPage) {
        throw new ForbiddenException('You do not have permission to access this mapping.');
      }
    }
    return mapping;
  }

  async create(createMappingDto: any, user?: any) {
    if (user) {
      const [source, page] = await Promise.all([
        this.prisma.source.findUnique({ where: { id: createMappingDto.sourceId } }),
        this.prisma.facebookPage.findUnique({ where: { id: createMappingDto.facebookPageId } }),
      ]);
      if (!source || !this.canAccessRecord(source.userId, user)) {
        throw new ForbiddenException('You do not have permission to use this source.');
      }
      if (!page || !this.canAccessRecord(page.userId, user)) {
        throw new ForbiddenException('You do not have permission to use this Facebook Page.');
      }
    }
    const existingSource = await this.prisma.mapping.findFirst({
      where: { sourceId: createMappingDto.sourceId }
    });
    
    if (existingSource) {
      throw new BadRequestException('This source is already connected to a Facebook page. A source can only be mapped to one page at a time.');
    }

    const existingPage = await this.prisma.mapping.findFirst({
      where: { facebookPageId: createMappingDto.facebookPageId },
      include: { source: true }
    });

    if (existingPage) {
      // Smart Logic: Check if the existing mapping is only an empty MEGA_CLOUD placeholder
      const isCloudSource = existingPage.source?.platform === 'MEGA_CLOUD';
      let hasVideos = false;
      if (isCloudSource) {
        const videoCount = await this.prisma.video.count({
          where: {
            sourceId: existingPage.sourceId,
            uploads: { some: { facebookPageId: createMappingDto.facebookPageId } }
          }
        });
        const cloudVideos = await this.prisma.video.count({
          where: { sourceId: existingPage.sourceId }
        });
        const totalUploads = await this.prisma.uploadHistory.count({
          where: { facebookPageId: createMappingDto.facebookPageId }
        });
        const defaultScheduleTimes = new Set(['12:00', '00:00', '04:30, 19:00', '04:30,19:00']);
        const hasCustomSchedule = Boolean(
          existingPage.scheduledTime && !defaultScheduleTimes.has(existingPage.scheduledTime.trim()),
        );
        hasVideos = (
          videoCount > 0 || 
          cloudVideos > 0 || 
          totalUploads > 0 || 
          !!existingPage.lastScheduledRun || 
          hasCustomSchedule ||
          !!existingPage.customHashtags
        );
      }

      if (isCloudSource && !hasVideos) {
        // Unused dummy cloud placeholder - delete it cleanly to allow the new mapping
        await this.prisma.mapping.delete({
          where: { id: existingPage.id }
        });
      } else {
        throw new BadRequestException('This Facebook page is already connected to an active source. A page can only have one active mapping at a time.');
      }
    }

    return this.prisma.mapping.create({
      data: createMappingDto,
    });
  }

  async findAll(user?: any) {
    if (!user) {
      return [];
    }

    const userCondition = user.role === 'ADMIN'
      ? [{ userId: user.id }, { userId: null }]
      : [{ userId: user.id }];

    const mappings = await this.prisma.mapping.findMany({
      where: {
        OR: [
          { source: { OR: userCondition } },
          { facebookPage: { OR: userCondition } }
        ]
      },
      include: {
        source: {
          include: {
            _count: {
              select: { videos: true },
            },
          },
        },
        facebookPage: true,
      }
    });

    const pageIds = Array.from(new Set(mappings.map(m => m.facebookPageId).filter(Boolean)));
    if (pageIds.length === 0) {
      return mappings;
    }

    const [campaigns, groupedCounts] = await Promise.all([
      this.prisma.imageCampaign.findMany({
        where: { facebookPageId: { in: pageIds } },
      }),
      this.prisma.imageQueueItem.groupBy({
        by: ['facebookPageId', 'status'],
        where: { facebookPageId: { in: pageIds } },
        _count: { _all: true },
      }),
    ]);

    const campaignByPageId = new Map(campaigns.map(c => [c.facebookPageId, c]));
    const countsByPageId = new Map<string, { pending: number; posted: number; failed: number }>();
    for (const row of groupedCounts) {
      const entry = countsByPageId.get(row.facebookPageId) || { pending: 0, posted: 0, failed: 0 };
      const cnt = row._count._all;
      if (row.status === 'PENDING' || row.status === 'PROCESSING') entry.pending += cnt;
      else if (row.status === 'POSTED') entry.posted += cnt;
      else if (row.status === 'FAILED') entry.failed += cnt;
      countsByPageId.set(row.facebookPageId, entry);
    }

    return mappings.map(m => {
      const c = campaignByPageId.get(m.facebookPageId) || null;
      const counts = countsByPageId.get(m.facebookPageId) || { pending: 0, posted: 0, failed: 0 };
      return {
        ...m,
        imageCampaign: c
          ? {
              id: c.id,
              isActive: c.isActive,
              postsPerDay: c.postsPerDay,
              intervalMinutes: c.intervalMinutes,
              startTimePkt: c.startTimePkt,
              postedToday: c.postedToday,
              lastPostedDatePkt: c.lastPostedDatePkt,
              nextRunAt: c.nextRunAt,
              lastError: c.lastError,
            }
          : null,
        imageCounts: counts,
      };
    });
  }

  async remove(id: string, user?: any) {
    await this.assertMappingOwnership(id, user);
    return this.prisma.mapping.delete({
      where: { id },
    });
  }

  async testMapping(id: string, user?: any) {
    await this.assertMappingOwnership(id, user);
    return this.syncService.testMapping(id);
  }

  async update(id: string, updateData: any, user?: any) {
    await this.assertMappingOwnership(id, user);
    if (updateData.scheduledTime !== undefined) {
      if (updateData.scheduledTime && updateData.scheduledTime !== '00:00') {
        updateData.lastScheduledRun = null;
      } else {
        updateData.lastScheduledRun = null;
      }
    }
    return this.prisma.mapping.update({
      where: { id },
      data: updateData,
    });
  }
}
