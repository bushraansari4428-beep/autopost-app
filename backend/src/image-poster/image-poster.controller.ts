import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Request,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ImagePosterService } from './image-poster.service';
import type { CampaignSettingsInput } from './image-poster.service';

@UseGuards(AuthGuard('jwt'))
@Controller('image-poster')
export class ImagePosterController {
  constructor(private readonly imagePosterService: ImagePosterService) {}

  @Get('overview')
  getOverview(@Request() req: any) {
    return this.imagePosterService.getOverview(req.user);
  }

  @Get('mega-storage')
  getMegaStorage(@Request() req: any) {
    return this.imagePosterService.getMegaStorageStatus(req.user);
  }

  @Post('mega-cleanup')
  cleanupMegaStorage(@Request() req: any) {
    return this.imagePosterService.cleanupMegaStorage(req.user);
  }

  @Post('backfill-ai-labels')
  backfillAiLabels(
    @Request() req: any,
    @Body() body?: { campaignId?: string; daysBack?: number },
  ) {
    return this.imagePosterService.backfillAiLabels(req.user, body);
  }

  @Put('campaigns/:pageId')
  upsertCampaign(
    @Request() req: any,
    @Param('pageId') pageId: string,
    @Body() body: CampaignSettingsInput,
  ) {
    return this.imagePosterService.upsertCampaignSettings(pageId, req.user, body);
  }

  @Post('campaigns/:pageId/upload-batch')
  @UseInterceptors(
    FilesInterceptor('files', 15, {
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  uploadBatch(
    @Request() req: any,
    @Param('pageId') pageId: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Body('items') items: string,
  ) {
    return this.imagePosterService.uploadBatch(pageId, req.user, files, items);
  }

  @Post('campaigns/:pageId/sync-captions')
  syncCaptionsFromCsv(
    @Request() req: any,
    @Param('pageId') pageId: string,
    @Body()
    body: {
      mode?: string;
      entries: Array<{ filename?: string; caption: string; sequenceNo: number }>;
    },
  ) {
    return this.imagePosterService.syncCaptionsFromCsv(pageId, req.user, body);
  }

  @Get('campaigns/:pageId/items')
  getCampaignItems(
    @Request() req: any,
    @Param('pageId') pageId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.imagePosterService.getCampaignItems(
      pageId,
      req.user,
      status,
      limit ? Number(limit) : 100,
      offset ? Number(offset) : 0,
    );
  }

  @Post('campaigns/:pageId/post-next')
  postNextNow(@Request() req: any, @Param('pageId') pageId: string) {
    return this.imagePosterService.postNextNow(pageId, req.user);
  }

  @Put('items/:itemId')
  updateItem(
    @Request() req: any,
    @Param('itemId') itemId: string,
    @Body() body: { caption?: string; direction?: 'up' | 'down' },
  ) {
    if (body?.direction) {
      return this.imagePosterService.moveItemSequence(itemId, req.user, body.direction);
    }
    return this.imagePosterService.updateItemCaption(itemId, req.user, body?.caption || '');
  }

  @Post('items/:itemId/retry')
  retryItem(@Request() req: any, @Param('itemId') itemId: string) {
    return this.imagePosterService.retryFailedItem(itemId, req.user);
  }

  @Delete('items/:itemId')
  deleteItem(@Request() req: any, @Param('itemId') itemId: string) {
    return this.imagePosterService.deleteQueueItem(itemId, req.user);
  }

  @Delete('campaigns/:pageId/pending')
  clearPending(@Request() req: any, @Param('pageId') pageId: string) {
    return this.imagePosterService.clearPendingQueue(pageId, req.user);
  }
}
