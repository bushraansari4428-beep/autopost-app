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

    const [completed, failed, processing, total, totalSources, connectedPages] = await Promise.all([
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
      })
    ]);

    return {
      completed,
      failed,
      processing,
      total,
      totalSources,
      connectedPages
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
