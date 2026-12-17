import { Controller, Get, Post, Body, Param, Delete, Put, Patch, Res, UseGuards, Request } from '@nestjs/common';
import { PagesService } from './pages.service';
import { AuthGuard } from '@nestjs/passport';

@UseGuards(AuthGuard('jwt'))
@Controller('pages')
export class PagesController {
  constructor(private readonly pagesService: PagesService) {}

  @Post()
  create(@Body() createPageDto: any, @Request() req: any) {
    if (req.user && req.user.id) {
      createPageDto.userId = req.user.id;
    }
    return this.pagesService.create(createPageDto);
  }

  @Post('bulk-import-tokens')
  bulkImportTokens(@Body() body: { tokens: string | string[] }, @Request() req: any) {
    return this.pagesService.bulkImportTokens(body.tokens, req.user);
  }

  @Post('facebook/oauth-callback')
  facebookOAuthCallback(
    @Body() body: { code: string; redirectUri: string; metaAppId?: string },
    @Request() req: any
  ) {
    return this.pagesService.handleFacebookOAuthCallback(
      body.code,
      body.redirectUri,
      req.user,
      body.metaAppId
    );
  }

  @Get('facebook/oauth-config')
  getFacebookOAuthConfig(@Request() req: any) {
    return this.pagesService.getFacebookOAuthConfig(req.user);
  }

  @Get('meta-apps')
  getMetaApps(@Request() req: any) {
    return this.pagesService.getMetaApps(req.user);
  }

  @Post('meta-apps')
  createOrSaveMetaApp(@Body() body: any, @Request() req: any) {
    return this.pagesService.createOrSaveMetaApp(body, req.user);
  }

  @Put('meta-apps/:id')
  updateMetaApp(@Param('id') id: string, @Body() body: any, @Request() req: any) {
    return this.pagesService.updateMetaApp(id, body, req.user);
  }

  @Delete('meta-apps/:id')
  deleteMetaApp(@Param('id') id: string, @Request() req: any) {
    return this.pagesService.deleteMetaApp(id, req.user);
  }

  @Get('youtube-channels')
  getYoutubeChannels(@Request() req: any) {
    return this.pagesService.getYoutubeChannels(req.user);
  }

  @Post('youtube-studio-sync')
  syncYoutubeStudioChannel(@Body() body: any, @Request() req: any) {
    return this.pagesService.syncYoutubeStudioChannel(body, req.user);
  }

  @Post('auto-link-youtube')
  autoLinkYoutubeChannels(@Request() req: any) {
    return this.pagesService.autoLinkYoutubeChannels(req.user);
  }

  @Get('youtube-mirror-queue')
  getYoutubeMirrorQueue(@Request() req: any) {
    return this.pagesService.getYoutubeMirrorQueue(req.user);
  }

  @Get('youtube-mirror-stream/:uploadHistoryId')
  streamYoutubeMirrorVideo(@Param('uploadHistoryId') uploadHistoryId: string, @Res() res: any, @Request() req: any) {
    return this.pagesService.streamYoutubeMirrorVideo(uploadHistoryId, res, req.user);
  }

  @Post('youtube-mirror-complete/:uploadHistoryId')
  completeYoutubeMirrorUpload(@Param('uploadHistoryId') uploadHistoryId: string, @Body() body: any, @Request() req: any) {
    return this.pagesService.completeYoutubeMirrorUpload(uploadHistoryId, body, req.user);
  }

  @Patch(':id/link-youtube')
  linkYoutubeChannel(@Param('id') id: string, @Body() body: { youtubeChannelId: string | null }, @Request() req: any) {
    return this.pagesService.linkYoutubeChannel(id, body.youtubeChannelId, req.user);
  }

  @Post('bulk-create-pages')
  bulkCreatePages(@Body() body: any, @Request() req: any) {
    return this.pagesService.bulkCreatePages(body, req.user);
  }

  @Post('fetch-creator-info')
  fetchCreatorInfo(@Body() body: { creatorUrl: string }) {
    return this.pagesService.fetchCreatorInfo(body.creatorUrl);
  }

  @Post(':id/sync-creator-identity')
  syncCreatorIdentity(@Param('id') id: string, @Body() body: any, @Request() req: any) {
    return this.pagesService.syncCreatorIdentity(id, body, req.user);
  }

  @Get('saved-accounts')
  getSavedAccounts(@Request() req: any) {
    return this.pagesService.getSavedAccounts(req.user);
  }

  @Get()
  findAll(@Request() req: any) {
    return this.pagesService.findAll(req.user);
  }

  @Get('local-folder-mappings')
  getLocalFolderMappings(@Request() req: any) {
    return this.pagesService.getLocalFolderMappings(req.user);
  }

  @Get(':id/statistics')
  getStatistics(@Param('id') id: string, @Request() req: any) {
    return this.pagesService.getStatistics(id, req.user);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Request() req: any) {
    return this.pagesService.findOne(id, req.user);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() updatePageDto: any, @Request() req: any) {
    return this.pagesService.update(id, updatePageDto, req.user);
  }

  @Post(':id/update-identity')
  updatePageIdentity(@Param('id') id: string, @Body() body: { name: string; bio?: string }, @Request() req: any) {
    return this.pagesService.updatePageIdentity(id, body, req.user);
  }

  @Put(':id/identity')
  putPageIdentity(@Param('id') id: string, @Body() body: { name: string; bio?: string }, @Request() req: any) {
    return this.pagesService.updatePageIdentity(id, body, req.user);
  }

  @Post('check-monetization')
  checkMonetization(@Request() req: any) {
    return this.pagesService.checkPagesMonetization(req.user);
  }

  @Post(':id/set-monetization')
  setPageMonetization(
    @Param('id') id: string,
    @Body() body: { hasContentMonetization: boolean; status?: string },
    @Request() req: any,
  ) {
    return this.pagesService.setPageMonetization(id, body, req.user);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Request() req: any) {
    return this.pagesService.remove(id, req.user);
  }
}
