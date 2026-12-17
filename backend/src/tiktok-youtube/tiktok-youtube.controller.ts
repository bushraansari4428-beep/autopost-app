import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request, UseInterceptors, UploadedFile, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { TiktokYoutubeService } from './tiktok-youtube.service';
import { YoutubeService } from './youtube.service';
import * as multer from 'multer';

@UseGuards(AuthGuard('jwt'))
@Controller('tiktok-youtube')
export class TiktokYoutubeController {
  constructor(
    private readonly tiktokYoutubeService: TiktokYoutubeService,
    private readonly youtubeService: YoutubeService,
  ) {}

  // ==========================================
  // YOUTUBE CHANNELS
  // ==========================================

  @Get('channels')
  async listChannels(@Request() req: any) {
    return this.tiktokYoutubeService.listChannels(req.user);
  }

  @Post('channels')
  async connectChannel(@Body() body: any, @Request() req: any) {
    return this.tiktokYoutubeService.connectChannel(body, req.user);
  }

  @Delete('channels/:id')
  async disconnectChannel(@Param('id') id: string, @Request() req: any) {
    return this.tiktokYoutubeService.disconnectChannel(id, req.user);
  }

  // ==========================================
  // OAUTH HELPERS
  // ==========================================

  @Get('oauth-url')
  getOAuthUrl(@Request() req: any, @Query('redirectUri') redirectUri: string, @Query('clientId') clientId?: string) {
    const cid = clientId || (req.user?.role === 'ADMIN' ? process.env.GOOGLE_CLIENT_ID : undefined);
    if (!cid) {
      return { url: null, error: 'Google Client ID is required. Please provide your own Google OAuth Client ID.' };
    }
    const scopes = [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/youtube',
    ].join(' ');

    const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
      cid,
    )}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(
      scopes,
    )}&access_type=offline&prompt=consent`;

    return { url };
  }

  @Post('oauth-callback')
  async handleOAuthCallback(@Body() body: any, @Request() req: any) {
    const { code, redirectUri, clientId, clientSecret } = body;
    return this.youtubeService.exchangeAuthCode(code, redirectUri, clientId, clientSecret, req.user);
  }

  // ==========================================
  // MAPPINGS
  // ==========================================

  @Get('mappings')
  async listMappings(@Request() req: any) {
    return this.tiktokYoutubeService.listMappings(req.user);
  }

  @Post('mappings')
  async createMapping(@Body() body: any, @Request() req: any) {
    return this.tiktokYoutubeService.createMapping(body, req.user);
  }

  @Put('mappings/:id')
  async updateMapping(@Param('id') id: string, @Body() body: any, @Request() req: any) {
    return this.tiktokYoutubeService.updateMapping(id, body, req.user);
  }

  @Delete('mappings/:id')
  async deleteMapping(@Param('id') id: string, @Request() req: any) {
    return this.tiktokYoutubeService.deleteMapping(id, req.user);
  }

  @Post('mappings/:id/sync')
  async manualSync(@Param('id') id: string, @Request() req: any) {
    return this.tiktokYoutubeService.syncMapping(id, true, req.user);
  }

  // ==========================================
  // HISTORY & STATS
  // ==========================================

  @Get('history')
  async getHistory(
    @Request() req: any,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const lim = limit ? parseInt(limit, 10) : 50;
    const off = offset ? parseInt(offset, 10) : 0;
    return this.tiktokYoutubeService.getHistory(req.user, lim, off);
  }

  @Get('stats')
  async getStats(@Request() req: any) {
    return this.tiktokYoutubeService.getStats(req.user);
  }

  // ==========================================
  // YOUTUBE CLOUD QUEUE & SCHEDULE
  // ==========================================

  @Post('channels/:id/cloud-upload')
  @UseInterceptors(
    FileInterceptor('video', {
      storage: multer.memoryStorage(),
    }),
  )
  async uploadCloudVideo(
    @Param('id') channelId: string,
    @UploadedFile() file: any,
    @Request() req: any,
  ) {
    if (!file) {
      throw new BadRequestException('No video file provided');
    }
    return this.tiktokYoutubeService.uploadCloudVideo(channelId, file.originalname, file.buffer, req.user);
  }

  @Get('channels/:id/cloud-queue')
  async getCloudQueue(@Param('id') channelId: string, @Request() req: any) {
    return this.tiktokYoutubeService.getCloudQueue(channelId, req.user);
  }

  @Put('channels/:id/cloud-schedule')
  async updateChannelSchedule(
    @Param('id') channelId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    return this.tiktokYoutubeService.updateChannelSchedule(channelId, body, req.user);
  }

  @Post('channels/:id/post-next')
  async postNextCloudVideo(@Param('id') channelId: string, @Request() req: any) {
    return this.tiktokYoutubeService.postNextCloudVideo(channelId, req.user);
  }

  @Delete('channels/:id/cloud-queue/:videoId')
  async deleteCloudQueueVideo(
    @Param('id') channelId: string,
    @Param('videoId') videoId: string,
    @Request() req: any,
  ) {
    return this.tiktokYoutubeService.deleteCloudQueueVideo(channelId, videoId, req.user);
  }

  @Delete('channels/:id/cloud-queue')
  async clearCloudQueue(
    @Param('id') channelId: string,
    @Body() body: { videoIds?: string[] },
    @Request() req: any,
  ) {
    return this.tiktokYoutubeService.clearCloudQueue(channelId, body?.videoIds, req.user);
  }
}

