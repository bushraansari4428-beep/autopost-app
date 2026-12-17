import { Controller, Get, Post, Put, Body, Param, Delete, UseGuards, Request } from '@nestjs/common';
import { MappingsService } from './mappings.service';
import { AuthGuard } from '@nestjs/passport';

@UseGuards(AuthGuard('jwt'))
@Controller('mappings')
export class MappingsController {
  constructor(private readonly mappingsService: MappingsService) {}

  @Post()
  create(@Body() createMappingDto: any, @Request() req: any) {
    return this.mappingsService.create(createMappingDto, req.user);
  }

  @Get()
  findAll(@Request() req: any) {
    return this.mappingsService.findAll(req.user);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Request() req: any) {
    return this.mappingsService.remove(id, req.user);
  }

  @Post(':id/test')
  testMapping(@Param('id') id: string, @Request() req: any) {
    return this.mappingsService.testMapping(id, req.user);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() updateData: any, @Request() req: any) {
    return this.mappingsService.update(id, updateData, req.user);
  }
}
