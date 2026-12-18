import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { FacebookModule } from '../facebook/facebook.module';
import { LogsModule } from '../logs/logs.module';
import { WorkersModule } from '../workers/workers.module';
import { ImagePosterController } from './image-poster.controller';
import { ImagePosterService } from './image-poster.service';

@Module({
  imports: [PrismaModule, FacebookModule, LogsModule, WorkersModule],
  controllers: [ImagePosterController],
  providers: [ImagePosterService],
  exports: [ImagePosterService],
})
export class ImagePosterModule {}
