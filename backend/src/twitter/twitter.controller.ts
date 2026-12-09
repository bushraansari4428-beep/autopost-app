import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { TwitterService } from './twitter.service';

@UseGuards(AuthGuard('jwt'))
@Controller('twitter')
export class TwitterController {
  constructor(private readonly twitterService: TwitterService) {}

  @Get('overview')
  getOverview(@Request() req: any) {
    return this.twitterService.getOverview(req.user);
  }

  @Put('settings')
  updateSettings(@Request() req: any, @Body() body: any) {
    return this.twitterService.updateSettings(req.user.id, body);
  }

  @Post('session')
  updateSession(@Request() req: any, @Body() body: { cookies: string }) {
    return this.twitterService.updateSessionCookies(req.user.id, body?.cookies || '');
  }

  @Post('accounts')
  addAccount(
    @Request() req: any,
    @Body()
    body: {
      username: string;
      facebookPageId?: string;
      appendHashtags?: boolean;
      defaultHashtags?: string;
    },
  ) {
    return this.twitterService.addAccount(req.user, body);
  }

  @Put('accounts/:id')
  updateAccount(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { isActive?: boolean },
  ) {
    return this.twitterService.updateAccount(req.user.id, id, body);
  }

  @Delete('accounts/:id')
  deleteAccount(@Request() req: any, @Param('id') id: string) {
    return this.twitterService.deleteAccount(req.user.id, id);
  }

  @Post('accounts/:id/check')
  checkAccount(@Request() req: any, @Param('id') id: string) {
    return this.twitterService.triggerManualCheck(req.user.id, id);
  }

  @Post('accounts/:id/routes')
  addRoute(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      facebookPageId: string;
      appendHashtags?: boolean;
      defaultHashtags?: string;
      isActive?: boolean;
    },
  ) {
    return this.twitterService.addOrUpdateRoute(req.user, id, body);
  }

  @Put('routes/:id')
  updateRoute(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      isActive?: boolean;
      appendHashtags?: boolean;
      defaultHashtags?: string;
    },
  ) {
    return this.twitterService.updateRoute(req.user.id, id, body);
  }

  @Delete('routes/:id')
  deleteRoute(@Request() req: any, @Param('id') id: string) {
    return this.twitterService.deleteRoute(req.user.id, id);
  }

  @Post('history/:id/retry')
  retryHistory(@Request() req: any, @Param('id') id: string) {
    return this.twitterService.retryFailedPost(req.user.id, id);
  }
}
