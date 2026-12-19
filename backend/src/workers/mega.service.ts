import { Injectable, Logger } from '@nestjs/common';
import { Storage, File } from 'megajs';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';

@Injectable()
export class MegaService {
  private readonly logger = new Logger(MegaService.name);
  private storageMap = new Map<string, Storage>();

  async getStorage(megaEmail?: string, megaPassword?: string): Promise<Storage> {
    const email = megaEmail || process.env.MEGA_EMAIL;
    const password = megaPassword || process.env.MEGA_PASSWORD;

    if (!email || !password) {
      throw new Error('MEGA credentials are not provided or set in environment variables.');
    }

    if (this.storageMap.has(email)) {
      return this.storageMap.get(email)!;
    }

    this.logger.log(`Logging into Mega.nz with ${email}...`);
    const storage = await new Storage({ 
      email, 
      password,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    }).ready;
    
    this.storageMap.set(email, storage);
    this.logger.log(`Successfully connected to Mega.nz for ${email}!`);
    return storage;
  }

  async uploadFile(filename: string, buffer: Buffer, megaEmail?: string, megaPassword?: string, folderName = 'AutoPost_Cloud'): Promise<string> {
    const storage = await this.getStorage(megaEmail, megaPassword);
    
    // Find or create specified folder
    let targetFolder = storage.root.children?.find((c: any) => c.name === folderName);
    if (!targetFolder) {
      targetFolder = await storage.mkdir(folderName);
    }

    this.logger.log(`Uploading ${filename} to Mega.nz in folder "${folderName}"...`);
    const file = await (targetFolder.upload(filename, buffer) as any).complete;
    
    const link = await file.link(false);
    this.logger.log(`Uploaded to Mega: ${link}`);
    return link as string;
  }

  async getOrCreateFolder(folderName: string, megaEmail?: string, megaPassword?: string): Promise<{ folderName: string; link?: string }> {
    const storage = await this.getStorage(megaEmail, megaPassword);
    let targetFolder = storage.root.children?.find((c: any) => c.name === folderName);
    if (!targetFolder) {
      targetFolder = await storage.mkdir(folderName);
    }
    let folderLink = '';
    try {
      folderLink = await (targetFolder as any).link(false);
    } catch (_) {}
    return { folderName, link: folderLink };
  }

  async downloadFile(megaUrl: string): Promise<string> {
    this.logger.log(`Downloading file from Mega.nz: ${megaUrl}`);
    const file = File.fromURL(megaUrl);
    await file.loadAttributes();

    const tempPath = path.join(os.tmpdir(), `mega_${Date.now()}_${file.name}`);
    const stream = file.download({});
    const writeStream = fs.createWriteStream(tempPath);

    return new Promise((resolve, reject) => {
      // Timeout after 5 minutes
      const timeout = setTimeout(() => {
        reject(new Error('Mega download timed out after 5 minutes.'));
      }, 5 * 60 * 1000);

      stream.pipe(writeStream);
      
      stream.on('end', () => {
        this.logger.log(`Download stream ended (network read complete): ${tempPath}`);
      });
      
      writeStream.on('finish', () => {
        clearTimeout(timeout);
        this.logger.log(`File write finished (flushed to disk): ${tempPath}`);
        resolve(tempPath);
      });

      stream.on('error', (err: any) => {
        clearTimeout(timeout);
        this.logger.error(`Mega download error: ${err.message}`);
        reject(err);
      });
      
      writeStream.on('error', (err: any) => {
        clearTimeout(timeout);
        this.logger.error(`File write error: ${err.message}`);
        reject(err);
      });
    });
  }

  private isVideoFilename(name?: string): boolean {
    if (!name) return false;
    return /\.(mp4|mov|mkv|avi|webm|m4v|flv|wmv)$/i.test(name);
  }

  private async scanMegaTree(storage: Storage) {
    let imageQueueFolders = 0;
    let imageQueueFiles = 0;
    let imageQueueBytes = 0;
    let videoFiles = 0;
    let videoBytes = 0;
    let trashItems = 0;
    let trashBytes = 0;

    const walk = (nodes: any[], inImageQueue: boolean, inTrash: boolean) => {
      for (const node of nodes || []) {
        const isImgFolder =
          inImageQueue || Boolean(node.directory && String(node.name || '').startsWith('AutoPost_ImageQueue_'));

        if (node.directory && isImgFolder && !inImageQueue) {
          imageQueueFolders++;
        }

        if (node.directory) {
          walk(node.children || [], isImgFolder, inTrash);
        } else {
          const size = Number(node.size || 0);
          if (inTrash) {
            trashItems++;
            trashBytes += size;
          } else if (isImgFolder) {
            imageQueueFiles++;
            imageQueueBytes += size;
          } else if (this.isVideoFilename(node.name)) {
            videoFiles++;
            videoBytes += size;
          }
        }
      }
    };

    walk(storage.root?.children || [], false, false);
    walk(storage.trash?.children || [], false, true);

    return {
      imageQueueFolders,
      imageQueueFiles,
      imageQueueBytes,
      videoFiles,
      videoBytes,
      trashItems,
      trashBytes,
    };
  }

  async getQuotaAndSummary(megaEmail?: string, megaPassword?: string) {
    const storage = await this.getStorage(megaEmail, megaPassword);
    try {
      await storage.reload();
    } catch {}
    const info: any = await storage.getAccountInfo();
    const tree = await this.scanMegaTree(storage);

    const spaceTotalBytes = Number(info?.spaceTotal || 0);
    const spaceUsedBytes = Number(info?.spaceUsed || 0);
    const spaceFreeBytes = Math.max(0, spaceTotalBytes - spaceUsedBytes);

    return {
      email: storage.email || megaEmail || process.env.MEGA_EMAIL || null,
      spaceTotalBytes,
      spaceUsedBytes,
      spaceFreeBytes,
      ...tree,
    };
  }

  async cleanupVideosAndTrash(megaEmail?: string, megaPassword?: string) {
    const storage = await this.getStorage(megaEmail, megaPassword);
    try {
      await storage.reload();
    } catch {}

    const beforeInfo: any = await storage.getAccountInfo();
    const beforeSummary = await this.scanMegaTree(storage);

    let deletedTrashItems = 0;
    let deletedVideoFiles = 0;
    const errors: string[] = [];

    const deleteInBatches = async (nodes: any[], labelFn: (n: any) => string, onSuccess: () => void) => {
      const CHUNK = 10;
      for (let i = 0; i < nodes.length; i += CHUNK) {
        const slice = nodes.slice(i, i + CHUNK);
        await Promise.all(
          slice.map(async (node) => {
            try {
              await (node as any).delete(true);
              onSuccess();
            } catch (e: any) {
              errors.push(`${labelFn(node)}: ${e?.message || 'delete failed'}`);
            }
          }),
        );
      }
    };

    // 1. Permanently empty MEGA Rubbish Bin (where old item.delete() piled up files)
    const trashNodes = [...(storage.trash?.children || [])].filter(
      (n) => !String(n.name || '').startsWith('AutoPost_ImageQueue_'),
    );
    await deleteInBatches(trashNodes, (n) => `trash(${n.name})`, () => {
      deletedTrashItems++;
    });

    // 2. Permanently delete video files outside AutoPost_ImageQueue_* folders
    const videoNodesToDelete: Array<{ node: any; parentName: string }> = [];
    const foldersToPrune: any[] = [];

    const collectFolderVideos = (nodes: any[], parentName = '') => {
      for (const node of [...(nodes || [])]) {
        const name = String(node.name || '');
        if (node.directory) {
          if (name.startsWith('AutoPost_ImageQueue_')) {
            // Strictly preserve all Image AutoPost queued packs
            continue;
          }
          collectFolderVideos(node.children || [], name);
          const hasNonVideo = (node.children || []).some(
            (c: any) => c.directory || !this.isVideoFilename(String(c.name || '')),
          );
          if (!hasNonVideo && (name.startsWith('AutoPost_Cloud') || name.startsWith('AutoPost_Videos'))) {
            foldersToPrune.push(node);
          }
        } else if (this.isVideoFilename(name)) {
          videoNodesToDelete.push({ node, parentName });
        }
      }
    };

    collectFolderVideos(storage.root?.children || [], 'root');

    await deleteInBatches(
      videoNodesToDelete.map((x) => x.node),
      (n) => `video(${n.name})`,
      () => {
        deletedVideoFiles++;
      },
    );

    // Prune now-empty legacy video folders
    for (const folder of foldersToPrune) {
      try {
        await (folder as any).delete(true);
      } catch {}
    }

    try {
      await storage.reload();
    } catch {}
    const afterInfo: any = await storage.getAccountInfo();
    const afterSummary = await this.scanMegaTree(storage);

    const beforeUsed = Number(beforeInfo?.spaceUsed || 0);
    const afterUsed = Number(afterInfo?.spaceUsed || 0);
    const spaceTotalBytes = Number(afterInfo?.spaceTotal || beforeInfo?.spaceTotal || 0);

    return {
      deletedTrashItems,
      deletedVideoFiles,
      freedBytes: Math.max(0, beforeUsed - afterUsed),
      beforeUsedBytes: beforeUsed,
      afterUsedBytes: afterUsed,
      spaceTotalBytes,
      spaceFreeBytes: Math.max(0, spaceTotalBytes - afterUsed),
      protectedImageQueueFiles: afterSummary.imageQueueFiles,
      protectedImageQueueBytes: afterSummary.imageQueueBytes,
      remainingVideoFiles: afterSummary.videoFiles,
      remainingTrashItems: afterSummary.trashItems,
      beforeSummary,
      errors: errors.slice(0, 10),
    };
  }

  async deleteFile(megaUrl: string, megaEmail?: string, megaPassword?: string): Promise<boolean> {
    try {
      const storage = await this.getStorage(megaEmail, megaPassword);
      
      // Search across all root children and subfolders
      const searchChildren = async (items: any[]): Promise<boolean> => {
        for (const item of items) {
          try {
            const link = await item.link(false);
            if (link === megaUrl) {
              this.logger.log(`Permanently deleting file from Mega.nz: ${item.name}`);
              await item.delete(true);
              return true;
            }
          } catch (_) {}

          if (item.children && Array.isArray(item.children)) {
            const found = await searchChildren(item.children);
            if (found) return true;
          }
        }
        return false;
      };

      if (storage.root.children) {
        const deleted = await searchChildren(storage.root.children);
        if (deleted) return true;
      }
      
      this.logger.warn(`File not found in Mega tree for deletion: ${megaUrl}`);
      return false;
    } catch (e: any) {
      this.logger.error(`Failed to delete file from Mega: ${e.message}`);
      return false;
    }
  }
}
