import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { stripImageMetadata } from './image-metadata.util';
import { ImagePosterService } from './image-poster.service';
import { MegaService } from '../workers/mega.service';
import { FacebookService } from '../facebook/facebook.service';

describe('ImagePoster Unit Verification', () => {
  describe('stripImageMetadata', () => {
    it('strips JPEG APP1 EXIF & COM segments while preserving JFIF & SOS/EOI', () => {
      const soi = Buffer.from([0xff, 0xd8]);
      const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46]); // APP0 JFIF
      const app1Exif = Buffer.from([0xff, 0xe1, 0x00, 0x06, 0x45, 0x78, 0x69, 0x66]); // APP1 EXIF
      const com = Buffer.from([0xff, 0xfe, 0x00, 0x05, 0x61, 0x62, 0x63]); // COM
      const sosAndEoi = Buffer.from([0xff, 0xda, 0x11, 0x22, 0xff, 0xd9]);

      const dirtyJpeg = Buffer.concat([soi, app0, app1Exif, com, sosAndEoi]);
      const cleanJpeg = stripImageMetadata(dirtyJpeg, 'image/jpeg');

      expect(cleanJpeg.equals(Buffer.concat([soi, app0, sosAndEoi]))).toBe(true);
    });

    it('strips PNG eXIf and tEXt chunks while preserving IHDR, IDAT, IEND', () => {
      const makeChunk = (type: string, data: Buffer) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length, 0);
        const typeBuf = Buffer.from(type, 'ascii');
        const crc = Buffer.alloc(4, 0);
        return Buffer.concat([len, typeBuf, data, crc]);
      };

      const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const ihdr = makeChunk('IHDR', Buffer.from([1, 2, 3, 4]));
      const text = makeChunk('tEXt', Buffer.from('Software\0Midjourney'));
      const exif = makeChunk('eXIf', Buffer.from([0x4d, 0x4d, 0x00, 0x2a]));
      const idat = makeChunk('IDAT', Buffer.from([9, 8, 7]));
      const iend = makeChunk('IEND', Buffer.alloc(0));

      const dirtyPng = Buffer.concat([sig, ihdr, text, exif, idat, iend]);
      const cleanPng = stripImageMetadata(dirtyPng, 'image/png');

      expect(cleanPng.equals(Buffer.concat([sig, ihdr, idat, iend]))).toBe(true);
    });
  });

  describe('ImagePosterService upload deduplication & sequential post + auto-discard', () => {
    it('blocks duplicate images/captions across pending & posted history', async () => {
      const imgA = Buffer.from('fake-image-A-bytes');
      const imgB = Buffer.from('fake-image-B-bytes');
      const hashA = crypto.createHash('sha256').update(imgA).digest('hex');
      const capHashA = crypto.createHash('sha256').update('hello world caption').digest('hex');

      const prismaMock: any = {
        facebookPage: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'page-uuid-1',
            pageId: '123456',
            name: 'Demo Page',
            userId: 'user-1',
            status: 'ACTIVE',
            user: { id: 'user-1', megaEmail: null, megaPassword: null },
          }),
        },
        imageCampaign: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'camp-1',
            userId: 'user-1',
            facebookPageId: 'page-uuid-1',
            isActive: true,
            postsPerDay: 6,
            intervalMinutes: 120,
            startTimePkt: '09:00',
            stripMetadata: true,
            postedToday: 0,
            lastPostedDatePkt: '2026-12-18',
            lastPostedAt: null,
            nextRunAt: new Date(),
            user: { id: 'user-1', megaEmail: null, megaPassword: null },
            facebookPage: { id: 'page-uuid-1', pageId: '123456', name: 'Demo Page', status: 'ACTIVE' },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        imageQueueItem: {
          findMany: jest.fn().mockResolvedValue([
            {
              imageHash: hashA,
              captionHash: capHashA,
              caption: 'Hello World Caption',
              sequenceNo: 1,
            },
          ]),
          create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'item-2', ...data })),
        },
      };

      const megaMock: any = {
        uploadFile: jest.fn().mockResolvedValue('https://mega.nz/file/new#key'),
      };
      const fbMock: any = {};
      const logsMock: any = { log: jest.fn().mockResolvedValue(undefined) };

      const service = new ImagePosterService(prismaMock, fbMock, megaMock, logsMock);

      const res = await service.uploadBatch(
        'page-uuid-1',
        { id: 'user-1', role: 'ADMIN' },
        [
          { originalname: '01.jpg', buffer: imgA, mimetype: 'image/jpeg' } as any,
          { originalname: '02.jpg', buffer: imgB, mimetype: 'image/jpeg' } as any,
        ],
        JSON.stringify([
          { originalFilename: '01.jpg', caption: 'Duplicate image A' },
          { originalFilename: '02.jpg', caption: 'Hello World Caption' },
        ]),
      );

      expect(res.uploaded).toBe(0);
      expect(res.skippedDuplicateImage).toBe(1);
      expect(res.skippedDuplicateCaption).toBe(1);
    });

    it('posts next sequence item to Facebook, discards from MEGA, and marks POSTED', async () => {
      const tmpFile = path.join(os.tmpdir(), `img-test-${Date.now()}.jpg`);
      fs.writeFileSync(tmpFile, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

      try {
        const prismaMock: any = {
          facebookPage: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'page-uuid-1',
              pageId: '123456',
              name: 'Demo Page',
              userId: 'user-1',
              status: 'ACTIVE',
              accessToken: 'fb-token',
              user: { id: 'user-1', megaEmail: null, megaPassword: null },
            }),
          },
          imageCampaign: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'camp-1',
              userId: 'user-1',
              facebookPageId: 'page-uuid-1',
              isActive: true,
              postsPerDay: 6,
              intervalMinutes: 120,
              startTimePkt: '09:00',
              customHashtags: '#daily',
              stripMetadata: true,
              isAiGenerated: true,
              postedToday: 0,
              lastPostedDatePkt: '2026-12-18',
              lastPostedAt: null,
              nextRunAt: new Date(),
              user: { id: 'user-1', megaEmail: null, megaPassword: null },
              facebookPage: {
                id: 'page-uuid-1',
                pageId: '123456',
                name: 'Demo Page',
                accessToken: 'fb-token',
                status: 'ACTIVE',
              },
            }),
            update: jest.fn().mockResolvedValue({}),
          },
          imageQueueItem: {
            findFirst: jest.fn().mockResolvedValue({
              id: 'item-1',
              campaignId: 'camp-1',
              sequenceNo: 1,
              originalFilename: '001.jpg',
              caption: 'Morning vibe',
              megaUrl: 'https://mega.nz/file/abc#xyz',
              mimeType: 'image/jpeg',
              status: 'PENDING',
            }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            update: jest.fn().mockResolvedValue({}),
          },
        };

        const megaMock: any = {
          downloadFile: jest.fn().mockResolvedValue(tmpFile),
          deleteFile: jest.fn().mockResolvedValue(true),
        };
        const fbMock: any = {
          uploadPhoto: jest.fn().mockResolvedValue({ id: 'fb_photo_1', post_id: '123456_999' }),
          markPostAsAiGenerated: jest.fn().mockResolvedValue(true),
        };
        const logsMock: any = { log: jest.fn().mockResolvedValue(undefined) };

        const service = new ImagePosterService(prismaMock, fbMock, megaMock, logsMock);
        const result: any = await service.postNextNow('page-uuid-1', { id: 'user-1', role: 'ADMIN' });

        expect(result.posted).toBe(true);
        expect(result.facebookPostId).toBe('123456_999');
        expect(result.discardedFromCloud).toBe(true);
        expect(fbMock.uploadPhoto).toHaveBeenCalledWith(
          '123456',
          'fb-token',
          expect.any(Buffer),
          'Morning vibe\n\n#daily',
          '001.jpg',
        );
        expect(fbMock.markPostAsAiGenerated).toHaveBeenCalledWith('123456_999', 'fb-token');
        expect(megaMock.deleteFile).toHaveBeenCalledWith(
          'https://mega.nz/file/abc#xyz',
          undefined,
          undefined,
        );
      } finally {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      }
    });

    it('supports overnight USA prime-time schedule (17:00 PKT, 10 posts, 100m gap across midnight)', () => {
      const service: any = new ImagePosterService({} as any, {} as any, {} as any, {} as any);

      // 12:30 PM PKT (outside yesterday's 5 PM - 8 AM window) -> waits until 5:00 PM PKT today
      const noonPkt = new Date('2026-12-19T12:30:00+05:00');
      const firstRun = service.computeNextRunAt({
        isActive: true,
        postsPerDay: 10,
        intervalMinutes: 100,
        startTimePkt: '17:00',
        postedToday: 0,
        lastPostedDatePkt: null,
        lastPostedAt: null,
        now: noonPkt,
      });
      expect(firstRun.toISOString()).toBe(new Date('2026-12-19T17:00:00+05:00').toISOString());

      // Post #5 at 11:40 PM PKT -> Post #6 must schedule at 1:20 AM PKT next day (not wait for 5 PM!)
      const post5At = new Date('2026-12-19T23:40:00+05:00');
      const post6Run = service.computeNextRunAt({
        isActive: true,
        postsPerDay: 10,
        intervalMinutes: 100,
        startTimePkt: '17:00',
        postedToday: 5,
        lastPostedDatePkt: '2026-12-19',
        lastPostedAt: post5At,
        now: new Date('2026-12-20T00:05:00+05:00'),
      });
      expect(post6Run.toISOString()).toBe(new Date('2026-12-20T01:20:00+05:00').toISOString());

      // Post #10 at 8:00 AM PKT -> quota reached (10/10) -> waits for 5:00 PM PKT same evening
      const post10At = new Date('2026-12-20T08:00:00+05:00');
      const nextCycleRun = service.computeNextRunAt({
        isActive: true,
        postsPerDay: 10,
        intervalMinutes: 100,
        startTimePkt: '17:00',
        postedToday: 10,
        lastPostedDatePkt: '2026-12-19',
        lastPostedAt: post10At,
        now: post10At,
      });
      expect(nextCycleRun.toISOString()).toBe(new Date('2026-12-20T17:00:00+05:00').toISOString());
    });

    it('schedules exact custom PKT time slots (e.g. 06:30 & 22:00) cleanly across days', () => {
      const service: any = new ImagePosterService({} as any, {} as any, {} as any, {} as any);

      // Saved at 16:50 PKT with slots ["22:00", "06:30"] -> next slot must be today 22:00 PKT
      const saveAt = new Date('2026-12-21T16:50:00+05:00');
      const next1 = service.computeNextRunAt({
        isActive: true,
        postsPerDay: 2,
        intervalMinutes: 120,
        startTimePkt: '06:30',
        customSlotsPkt: '22:00,06:30',
        postedToday: 0,
        lastPostedDatePkt: '2026-12-21',
        lastPostedAt: null,
        now: saveAt,
      });
      expect(next1.toISOString()).toBe(new Date('2026-12-21T22:00:00+05:00').toISOString());

      // After 22:00 slot runs (e.g. 22:01) -> next slot must be tomorrow 06:30 PKT
      const ranAt = new Date('2026-12-21T22:01:00+05:00');
      const next2 = service.computeNextRunAt({
        isActive: true,
        postsPerDay: 2,
        intervalMinutes: 120,
        startTimePkt: '06:30',
        customSlotsPkt: '22:00,06:30',
        postedToday: 1,
        lastPostedDatePkt: '2026-12-21',
        lastPostedAt: ranAt,
        previousScheduledAt: next1,
        now: ranAt,
      });
      expect(next2.toISOString()).toBe(new Date('2026-12-22T06:30:00+05:00').toISOString());
    });

    it('preserves CSV caption hashtags and deduplicates optional permanent hashtags', () => {
      const service = new ImagePosterService({} as any, {} as any, {} as any, {} as any);

      expect(
        service.buildFinalFacebookCaption(
          'Rare ocean boulder reveals honeycomb veins.\n\n#Nature #Geology #OceanLife',
          '',
        ),
      ).toBe('Rare ocean boulder reveals honeycomb veins.\n\n#Nature #Geology #OceanLife');

      expect(
        service.buildFinalFacebookCaption(
          'Rare ocean boulder.\n\n#Nature #Geology #OceanLife',
          '#nature ##Geology #ViralFinds',
        ),
      ).toBe('Rare ocean boulder.\n\n#Nature #Geology #OceanLife\n\n#ViralFinds');
    });

    it('exposes videoMapping metadata in getOverview for TikTok/YouTube/Instagram pages and allows >24 postsPerDay', async () => {
      const prismaMock: any = {
        facebookPage: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'page-tk', pageId: '111', name: 'TikTok Page', status: 'ACTIVE', tokenExpiry: null },
            { id: 'page-cloud', pageId: '222', name: 'Cloud Page', status: 'ACTIVE', tokenExpiry: null },
          ]),
          findUnique: jest.fn().mockResolvedValue({
            id: 'page-tk',
            pageId: '111',
            name: 'TikTok Page',
            userId: 'user-1',
            status: 'ACTIVE',
            user: { id: 'user-1', megaEmail: null, megaPassword: null },
          }),
        },
        imageCampaign: {
          findMany: jest.fn().mockResolvedValue([]),
          findUnique: jest.fn().mockResolvedValue({
            id: 'camp-tk',
            userId: 'user-1',
            facebookPageId: 'page-tk',
            isActive: true,
            postsPerDay: 6,
            intervalMinutes: 120,
            startTimePkt: '09:00',
            customHashtags: null,
            stripMetadata: true,
            postedToday: 0,
            lastPostedDatePkt: '2026-12-21',
            lastPostedAt: null,
            nextRunAt: null,
            lastError: null,
            user: { id: 'user-1', megaEmail: null, megaPassword: null },
            facebookPage: { id: 'page-tk', pageId: '111', name: 'TikTok Page', status: 'ACTIVE' },
          }),
          update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'camp-tk', ...data })),
        },
        mapping: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'map-1',
              facebookPageId: 'page-tk',
              status: 'ACTIVE',
              scheduledTime: '04:30',
              videosPerDay: 1,
              source: { id: 'src-1', platform: 'TIKTOK', name: 'Creator TK', url: 'https://www.tiktok.com/@creator' },
            },
          ]),
        },
        imageQueueItem: {
          groupBy: jest.fn().mockResolvedValue([]),
        },
      };

      const service = new ImagePosterService(prismaMock, {} as any, {} as any, {} as any);
      const overview = await service.getOverview({ id: 'user-1', role: 'ADMIN' });

      expect(overview.stats.videoMappedPages).toBe(1);
      expect(overview.pages[0].videoMapping).toEqual({
        id: 'map-1',
        status: 'ACTIVE',
        platform: 'TIKTOK',
        sourceName: 'Creator TK',
        sourceUrl: 'https://www.tiktok.com/@creator',
        scheduledTime: '04:30',
        videosPerDay: 1,
      });
      expect(overview.pages[1].videoMapping).toBeNull();

      const updated: any = await service.upsertCampaignSettings(
        'page-tk',
        { id: 'user-1', role: 'ADMIN' },
        { postsPerDay: 40, intervalMinutes: 30 },
      );
      expect(updated.postsPerDay).toBe(40);
      expect(updated.intervalMinutes).toBe(30);
    });
  });

  describe('MegaService permanent delete & ImageQueue protection', () => {
    it('permanently deletes Rubbish Bin + .mp4 files while preserving AutoPost_ImageQueue_*', async () => {
      const mega = new MegaService();
      const trashDelete = jest.fn().mockResolvedValue(true);
      const vidDelete = jest.fn().mockResolvedValue(true);
      const imgDelete = jest.fn().mockResolvedValue(true);

      const mockStorage: any = {
        email: 'test@mega.nz',
        reload: jest.fn().mockResolvedValue(undefined),
        getAccountInfo: jest
          .fn()
          .mockResolvedValueOnce({ spaceUsed: 15 * 1024 ** 3, spaceTotal: 20 * 1024 ** 3 })
          .mockResolvedValueOnce({ spaceUsed: 600 * 1024 ** 2, spaceTotal: 20 * 1024 ** 3 }),
        trash: {
          children: [{ name: 'old_video.mp4', size: 5000000, directory: false, delete: trashDelete }],
        },
        root: {
          children: [
            {
              name: 'AutoPost_ImageQueue_1284980354699529',
              directory: true,
              children: [{ name: '00001_img.png', size: 2000000, directory: false, delete: imgDelete }],
            },
            {
              name: 'AutoPost_Cloud',
              directory: true,
              children: [{ name: 'legacy_clip.mp4', size: 10000000, directory: false, delete: vidDelete }],
              delete: jest.fn(),
            },
          ],
        },
      };

      jest.spyOn(mega, 'getStorage').mockResolvedValue(mockStorage);

      const res = await mega.cleanupVideosAndTrash();
      expect(trashDelete).toHaveBeenCalledWith(true);
      expect(vidDelete).toHaveBeenCalledWith(true);
      expect(imgDelete).not.toHaveBeenCalled();
      expect(res.deletedTrashItems).toBe(1);
      expect(res.deletedVideoFiles).toBe(1);
      expect(res.protectedImageQueueFiles).toBe(1);
    });
  });

  describe('AI Disclosure labeling & backfill', () => {
    it('backfills AI labels on posted items and returns accurate counts', async () => {
      const prismaMock: any = {
        facebookPage: {
          findMany: jest.fn().mockResolvedValue([{ id: 'page-uuid-1' }]),
        },
        imageQueueItem: {
          findMany: jest.fn().mockResolvedValue([
            {
              facebookPostId: '123_1',
              campaign: { facebookPage: { accessToken: 'tok-1' } },
            },
            {
              facebookPostId: '123_2',
              campaign: { facebookPage: { accessToken: 'tok-1' } },
            },
          ]),
        },
      };

      const fbMock: any = {
        markPostAsAiGenerated: jest
          .fn()
          .mockResolvedValueOnce(true)
          .mockResolvedValueOnce(false),
      };
      const logsMock: any = { log: jest.fn().mockResolvedValue(undefined) };

      const service = new ImagePosterService(prismaMock, fbMock, {} as any, logsMock);
      const res = await service.backfillAiLabels({ id: 'user-1', role: 'ADMIN' }, { daysBack: 14 });

      expect(res).toEqual({ total: 2, succeeded: 1, failed: 1 });
      expect(fbMock.markPostAsAiGenerated).toHaveBeenNthCalledWith(1, '123_1', 'tok-1');
      expect(fbMock.markPostAsAiGenerated).toHaveBeenNthCalledWith(2, '123_2', 'tok-1');
    });

    it('calls Graph API v27.0 POST /{postId} with is_ai_generated=true', async () => {
      const fb = new FacebookService();
      const origFetch = global.fetch;
      const fetchMock = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true }),
      });
      global.fetch = fetchMock as any;

      try {
        const ok = await fb.markPostAsAiGenerated('12345_67890', 'page-tok');
        expect(ok).toBe(true);
        expect(fetchMock).toHaveBeenCalledWith(
          'https://graph.facebook.com/v27.0/12345_67890',
          expect.objectContaining({
            method: 'POST',
            body: 'is_ai_generated=true&access_token=page-tok',
          }),
        );
      } finally {
        global.fetch = origFetch;
      }
    });

    it('syncs CSV captions & hashtags onto existing PENDING queue items without re-uploading images', async () => {
      const updateMock = jest.fn().mockResolvedValue({});
      const prismaMock: any = {
        facebookPage: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'page-uuid-1',
            pageId: '123456',
            name: 'Unexplained Finds',
            userId: 'user-1',
            user: { id: 'user-1', megaEmail: null, megaPassword: null },
          }),
        },
        imageCampaign: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'camp-1',
            userId: 'user-1',
            facebookPageId: 'page-uuid-1',
            facebookPage: { id: 'page-uuid-1', name: 'Unexplained Finds' },
            user: { id: 'user-1', megaEmail: null, megaPassword: null },
          }),
        },
        imageQueueItem: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'item-23',
              sequenceNo: 23,
              originalFilename: 'unexplained_finds_2026-12-18_23.png',
              caption: 'Old caption 23',
            },
            {
              id: 'item-24',
              sequenceNo: 24,
              originalFilename: 'unexplained_finds_2026-12-18_24.png',
              caption: 'Caption 24\n\n#History #Mystery',
            },
          ]),
          update: updateMock,
        },
      };

      const logsMock: any = { log: jest.fn().mockResolvedValue(undefined) };
      const service = new ImagePosterService(prismaMock, {} as any, {} as any, logsMock);

      const res = await service.syncCaptionsFromCsv(
        'page-uuid-1',
        { id: 'user-1', role: 'ADMIN' },
        {
          mode: 'csv-mapped',
          entries: [
            {
              filename: 'unexplained_finds_2026-12-18_23.png',
              caption: 'New caption 23\n\n#AncientHistory #Unexplained',
              sequenceNo: 23,
            },
            {
              filename: 'unexplained_finds_2026-12-18_24.png',
              caption: 'Caption 24\n\n#History #Mystery',
              sequenceNo: 24,
            },
          ],
        },
      );

      expect(res).toEqual({ totalPending: 2, updated: 1, unchanged: 1, unmatched: 0 });
      expect(updateMock).toHaveBeenCalledTimes(1);
      expect(updateMock).toHaveBeenCalledWith({
        where: { id: 'item-23' },
        data: {
          caption: 'New caption 23\n\n#AncientHistory #Unexplained',
          captionHash: expect.any(String),
        },
      });
    });
  });
});
