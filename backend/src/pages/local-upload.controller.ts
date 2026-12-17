import { Controller, Get, Post, Delete, Param, Body, Request, UseInterceptors, UploadedFile, UseGuards, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { SyncService } from '../workers/sync.service';
import * as multer from 'multer';
import * as path from 'path';
import * as os from 'os';

@Controller('pages')
export class LocalUploadController {
  constructor(private readonly syncService: SyncService) {}

  @Get('photo-targets')
  @UseGuards(AuthGuard('jwt'))
  async getPhotoTargets(@Request() req: any) {
    try {
      return await this.syncService.getPhotoTargets(req.user);
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  @Post('photo-upload')
  @UseGuards(AuthGuard('jwt'))
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: multer.memoryStorage(),
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  async uploadPhotoDirect(
    @Body('pageId') pageId: string,
    @UploadedFile() file: any,
    @Body('caption') caption: string,
    @Request() req: any,
  ) {
    if (!file) {
      throw new BadRequestException('No photo file provided');
    }
    if (!pageId) {
      throw new BadRequestException('pageId must be provided in body');
    }

    try {
      return await this.syncService.processPhotoUpload(
        pageId,
        file.buffer,
        caption || '',
        file.originalname,
        req.user,
      );
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  @Post(':id/photo-upload')
  @UseGuards(AuthGuard('jwt'))
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: multer.memoryStorage(),
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  async uploadPhoto(
    @Param('id') pageId: string,
    @UploadedFile() file: any,
    @Body('caption') caption: string,
    @Request() req: any,
  ) {
    if (!file) {
      throw new BadRequestException('No photo file provided');
    }

    try {
      return await this.syncService.processPhotoUpload(
        pageId,
        file.buffer,
        caption || '',
        file.originalname,
        req.user,
      );
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  @Post(':id/local-upload')
  @UseGuards(AuthGuard('jwt'))
  @UseInterceptors(
    FileInterceptor('video', {
      storage: multer.diskStorage({
        destination: os.tmpdir(),
        filename: (req: any, file: any, cb: any) => {
          const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
          const ext = path.extname(file.originalname);
          cb(null, `local_upload_${uniqueSuffix}${ext}`);
        },
      }),
    }),
  )
  async uploadLocalVideo(
    @Param('id') pageId: string,
    @UploadedFile() file: any,
    @Request() req: any,
  ) {
    if (!file) {
      throw new BadRequestException('No video file provided');
    }

    try {
      const originalName = path.parse(file.originalname).name;
      const result = await this.syncService.processLocalVideo(pageId, file.path, originalName, req.user);
      
      // Clean up temp file
      const fs = require('fs');
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }

      return result;
    } catch (error: any) {
      const fs = require('fs');
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
      throw new BadRequestException(error.message);
    }
  }
  @Post(':id/cloud-upload')
  @UseGuards(AuthGuard('jwt'))
  @UseInterceptors(
    FileInterceptor('video', {
      storage: multer.memoryStorage(),
    }),
  )
  async uploadCloudVideo(
    @Param('id') pageId: string,
    @UploadedFile() file: any,
    @Request() req: any,
  ) {
    if (!file) {
      throw new BadRequestException('No video file provided');
    }

    try {
      const originalName = path.parse(file.originalname).name;
      const result = await this.syncService.processCloudUpload(pageId, originalName, file.buffer, req.user);
      return result;
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  @Get(':id/cloud-queue')
  @UseGuards(AuthGuard('jwt'))
  async getCloudQueue(
    @Param('id') pageId: string,
    @Request() req: any,
  ) {
    try {
      return await this.syncService.getCloudQueue(pageId, req.user);
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  @Delete(':id/cloud-queue/:videoId')
  @UseGuards(AuthGuard('jwt'))
  async deleteCloudQueueVideo(
    @Param('id') pageId: string,
    @Param('videoId') videoId: string,
    @Request() req: any,
  ) {
    try {
      return await this.syncService.deleteCloudQueueVideo(pageId, videoId, req.user);
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  @Delete(':id/cloud-queue')
  @UseGuards(AuthGuard('jwt'))
  async deleteCloudQueue(
    @Param('id') pageId: string,
    @Body() body: { videoIds?: string[] },
    @Request() req: any,
  ) {
    try {
      return await this.syncService.deleteCloudQueue(pageId, body?.videoIds, req.user);
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }
}
