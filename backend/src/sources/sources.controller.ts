import { Controller, Get, Post, Body, Param, Delete, Put, UseGuards, Query, Request } from '@nestjs/common';
import { SourcesService } from './sources.service';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Role } from '@prisma/client';

@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller('sources')
export class SourcesController {
  constructor(private readonly sourcesService: SourcesService) {}

  @Post()
  async create(@Body() createSourceDto: any, @Request() req: any) {
    try {
      if (req.user && req.user.id) {
        createSourceDto.userId = req.user.id;
      }
      return await this.sourcesService.create(createSourceDto);
    } catch (error: any) {
      console.error('Source creation error:', error);
      throw new (require('@nestjs/common').HttpException)(
        `Failed to create source: ${error.message || error}`,
        500
      );
    }
  }

  @Get()
  findAll(@Request() req: any) {
    return this.sourcesService.findAll(req.user);
  }

  @Get('debug-env')
  @Roles(Role.ADMIN)
  getEnv() {
    return { db: process.env.DATABASE_URL };
  }

  @Get('debug-loader')
  @Roles(Role.ADMIN)
  async debugLoader() {
    try {
      const url = encodeURIComponent('https://www.youtube.com/watch?v=oY45BsUygCc');
      const res = await fetch(`https://loader.to/ajax/download.php?format=720&url=${url}`);
      const data = await res.json();
      return { status: res.status, data };
    } catch (e) {
      return { error: e.message };
    }
  }

  @Get('debug-ytdlp')
  @Roles(Role.ADMIN)
  async debugYtdlp(@Query('url') url: string, @Query('args') args: string) {
    const { execPromise } = require('../utils/exec.util');
    try {
      const extraArgs = args ? decodeURIComponent(args) : '';
      const { stdout, stderr } = await execPromise(`./yt-dlp --cookies cookies.txt ${extraArgs} -v --dump-json --playlist-end 1 "${url}"`);
      return { stdout: stdout.substring(0, 500), stderr };
    } catch (e) {
      return { error: e.message, stderr: e.stderr };
    }
  }

  @Get('debug-cobalt')
  @Roles(Role.ADMIN)
  async debugCobalt(@Query('url') url: string, @Query('api') api: string) {
    try {
      const response = await fetch(api || 'https://cobalt-api.kwiatekm.cloud/api/json', {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          url: url,
          vCodec: 'h264',
          vQuality: '720'
        })
      });
      const data = await response.json();
      return data;
    } catch (error) {
      return { error: error.message };
    }
  }

  @Get('debug-ytdl-core')
  @Roles(Role.ADMIN)
  async debugYtdlCore(@Query('url') url: string) {
    try {
      const ytdl = require('@distube/ytdl-core');
      const info = await ytdl.getInfo(url);
      return { 
        title: info.videoDetails.title,
        id: info.videoDetails.videoId,
        formats: info.formats.length 
      };
    } catch (e) {
      return { error: e.message };
    }
  }

  @Get('debug-rss')
  @Roles(Role.ADMIN)
  async debugRss(@Query('channelId') channelId: string) {
    try {
      const response = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
      if (!response.ok) {
        return { error: `HTTP ${response.status}` };
      }
      const text = await response.text();
      return { success: true, length: text.length, snippet: text.substring(0, 500) };
    } catch (e) {
      return { error: e.message };
    }
  }

  @Get('debug-invidious')
  @Roles(Role.ADMIN)
  async debugInvidious(@Query('id') id: string, @Query('api') api: string) {
    try {
      const baseUrl = api || 'https://inv.tux.pizza';
      const response = await fetch(`${baseUrl}/api/v1/videos/${id}`);
      if (!response.ok) {
        return { error: `HTTP ${response.status}` };
      }
      const data = await response.json();
      return { success: true, title: data.title, formats: data.formatStreams?.length };
    } catch (e) {
      return { error: e.message };
    }
  }

  @Get('debug-curl')
  @Roles(Role.ADMIN)
  async debugCurl(@Query('url') url: string) {
    try {
      const { exec } = require('child_process');
      return new Promise((resolve) => {
        exec(`curl -sL "${url}" | head -c 500`, (error: any, stdout: any, stderr: any) => {
          resolve({ stdout, stderr, error: error?.message });
        });
      });
    } catch (e) {
      return { error: e.message };
    }
  }

  @Get('debug-tiktok')
  @Roles(Role.ADMIN)
  async debugTiktok(@Query('url') url: string) {
    try {
      const { exec } = require('child_process');
      return new Promise((resolve) => {
        exec(`./yt-dlp --flat-playlist --playlist-end 1 --print id "${url}"`, (error: any, stdout: any, stderr: any) => {
          resolve({ stdout, stderr, error: error?.message });
        });
      });
    } catch (e) {
      return { error: e.message };
    }
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Request() req: any) {
    return this.sourcesService.findOne(id, req.user);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() updateSourceDto: any, @Request() req: any) {
    return this.sourcesService.update(id, updateSourceDto, req.user);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Request() req: any) {
    return this.sourcesService.remove(id, req.user);
  }
}
