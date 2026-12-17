import { Controller, Get, Post, Body, UseGuards, Request } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { AuthGuard } from '@nestjs/passport';

@Controller('notifications')
@UseGuards(AuthGuard('jwt'))
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  async getAlerts(@Request() req: any) {
    return await this.notificationsService.getActiveAlerts(req.user);
  }

  @Post('dismiss')
  dismissAlert(@Request() req: any, @Body() body: { alertId?: string; alertIds?: string[] }) {
    if (body.alertId) {
      return this.notificationsService.dismissAlert(body.alertId, req.user?.id);
    }
    if (body.alertIds && Array.isArray(body.alertIds)) {
      return this.notificationsService.dismissAll(body.alertIds, req.user?.id);
    }
    return { success: true };
  }
}
