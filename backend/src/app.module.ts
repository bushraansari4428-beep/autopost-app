import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { PrismaModule } from './prisma/prisma.module';
import { SourcesModule } from './sources/sources.module';
import { PagesModule } from './pages/pages.module';
import { MappingsModule } from './mappings/mappings.module';
import { HistoryModule } from './history/history.module';
import { WorkersModule } from './workers/workers.module';
import { LogsModule } from './logs/logs.module';
import { WebhooksController } from './webhooks.controller';

import { FacebookModule } from './facebook/facebook.module';
import { MailModule } from './mail/mail.module';
import { UsersModule } from './users/users.module';

import { NotificationsModule } from './notifications/notifications.module';
import { TiktokYoutubeModule } from './tiktok-youtube/tiktok-youtube.module';
import { PromptsModule } from './prompts/prompts.module';
import { TwitterModule } from './twitter/twitter.module';
import { ImagePosterModule } from './image-poster/image-poster.module';

@Module({
  imports: [
    PrismaModule, 
    AuthModule, 
    SourcesModule,
    PagesModule,
    MappingsModule,
    HistoryModule,
    FacebookModule,
    MailModule,
    UsersModule,
    LogsModule,
    WorkersModule,
    NotificationsModule,
    TiktokYoutubeModule,
    PromptsModule,
    TwitterModule,
    ImagePosterModule,
  ],
  controllers: [AppController, WebhooksController],
  providers: [AppService],
})
export class AppModule {}
