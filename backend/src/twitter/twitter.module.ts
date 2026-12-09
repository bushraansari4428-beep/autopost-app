import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { FacebookModule } from '../facebook/facebook.module';
import { LogsModule } from '../logs/logs.module';
import { TwitterController } from './twitter.controller';
import { TwitterService } from './twitter.service';
import { XScraperService } from './x-scraper.service';

@Module({
  imports: [PrismaModule, FacebookModule, LogsModule],
  controllers: [TwitterController],
  providers: [TwitterService, XScraperService],
  exports: [TwitterService],
})
export class TwitterModule {}
