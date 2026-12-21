import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class FacebookService {
  private readonly logger = new Logger(FacebookService.name);
  private readonly graphApiVersion = 'v22.0';
  private readonly graphApiBase = `https://graph.facebook.com/${this.graphApiVersion}`;

  /**
   * Initialize a resumable video upload session.
   * @param pageId The Facebook Page ID
   * @param accessToken The Page Access Token
   * @param fileSize The total size of the video file in bytes
   * @returns The video ID and upload session ID
   */
  async initializeUpload(pageId: string, accessToken: string, fileSize: number): Promise<{ videoId: string; uploadSessionId: string }> {
    this.logger.log(`Initializing upload for Page ID: ${pageId}, Size: ${fileSize}`);
    
    const url = `${this.graphApiBase}/${pageId}/videos`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        access_token: accessToken,
        upload_phase: 'start',
        file_size: fileSize,
      }),
    });

    const data = await response.json();
    if (!response.ok || data.error) {
      this.logger.error(`Error initializing upload: ${JSON.stringify(data.error)}`);
      throw new Error(data.error?.message || 'Failed to initialize video upload');
    }

    return {
      videoId: data.video_id,
      uploadSessionId: data.upload_session_id,
    };
  }

  /**
   * Upload a chunk of the video file.
   * @param pageId The Facebook Page ID
   * @param accessToken The Page Access Token
   * @param uploadSessionId The upload session ID obtained from initialization
   * @param startOffset The start offset in bytes
   * @param chunk The video chunk buffer
   */
  async uploadChunk(
    pageId: string, 
    accessToken: string, 
    uploadSessionId: string, 
    startOffset: number, 
    chunk: Buffer
  ): Promise<any> {
    const url = `${this.graphApiBase}/${pageId}/videos`;
    
    // Facebook requires multipart/form-data for chunks
    const formData = new FormData();
    formData.append('access_token', accessToken);
    formData.append('upload_phase', 'transfer');
    formData.append('upload_session_id', uploadSessionId);
    formData.append('start_offset', startOffset.toString());
    formData.append('video_file_chunk', new Blob([new Uint8Array(chunk)]), 'chunk');

    const response = await fetch(url, {
      method: 'POST',
      body: formData,
    });

    const data = await response.json();
    if (!response.ok || data.error) {
      this.logger.error(`Error uploading chunk: ${JSON.stringify(data.error)}`);
      throw new Error(data.error?.message || 'Failed to upload video chunk');
    }

    return data;
  }

  /**
   * Finish the resumable upload session and publish the video.
   * @param pageId The Facebook Page ID
   * @param accessToken The Page Access Token
   * @param uploadSessionId The upload session ID
   * @param title The video title
   * @param description The video description
   */
  async finishUpload(
    pageId: string, 
    accessToken: string, 
    uploadSessionId: string, 
    title?: string, 
    description?: string
  ): Promise<any> {
    this.logger.log(`Finishing upload session: ${uploadSessionId} for Page ID: ${pageId}`);
    
    const url = `${this.graphApiBase}/${pageId}/videos`;
    
    const payload: any = {
      access_token: accessToken,
      upload_phase: 'finish',
      upload_session_id: uploadSessionId,
    };

    if (title) payload.title = title;
    if (description) payload.description = description;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();
    if (!response.ok || data.error) {
      this.logger.error(`Error finishing upload: ${JSON.stringify(data.error)}`);
      throw new Error(data.error?.message || 'Failed to finish video upload');
    }

    this.logger.log(`Successfully published video. FB Video ID: ${data.id || data.video_id || 'unknown'}`);
    return data;
  }

  /**
   * Upload and publish a video buffer directly to a Facebook Page using chunked Graph API upload.
   */
  async uploadVideoBuffer(
    pageId: string,
    accessToken: string,
    videoBuffer: Buffer,
    description?: string,
  ): Promise<{ id: string }> {
    const fileSize = videoBuffer.length;
    if (fileSize < 1024) {
      throw new Error(`Video buffer too small (${fileSize} bytes)`);
    }

    const { videoId, uploadSessionId } = await this.initializeUpload(pageId, accessToken, fileSize);
    const chunkSize = 4 * 1024 * 1024; // 4 MB chunks
    let offset = 0;

    while (offset < fileSize) {
      const end = Math.min(offset + chunkSize, fileSize);
      const chunk = videoBuffer.subarray(offset, end);
      await this.uploadChunk(pageId, accessToken, uploadSessionId, offset, chunk);
      offset = end;
    }

    await this.finishUpload(pageId, accessToken, uploadSessionId, undefined, description);
    return { id: videoId };
  }

  /**
   * Upload and publish a photo with caption directly to a Facebook Page.
   * @param pageId The Facebook Page ID
   * @param accessToken The Page Access Token
   * @param imageBuffer The binary buffer of the image
   * @param caption The post caption / message
   * @param filename The original or generated file name
   */
  async uploadPhoto(
    pageId: string,
    accessToken: string,
    imageBuffer: Buffer,
    caption?: string,
    filename = 'photo.jpg'
  ): Promise<{ id: string; post_id?: string }> {
    this.logger.log(`Uploading photo to Facebook Page ID: ${pageId}, Size: ${imageBuffer.length} bytes`);

    const url = `${this.graphApiBase}/${pageId}/photos`;
    const formData = new FormData();
    formData.append('access_token', accessToken);
    if (caption && caption.trim()) {
      formData.append('message', caption.trim());
    }
    formData.append('published', 'true');

    let mimeType = 'image/jpeg';
    if (filename.toLowerCase().endsWith('.png')) mimeType = 'image/png';
    else if (filename.toLowerCase().endsWith('.webp')) mimeType = 'image/webp';

    formData.append(
      'source',
      new Blob([new Uint8Array(imageBuffer)], { type: mimeType }),
      filename
    );

    const response = await fetch(url, {
      method: 'POST',
      body: formData,
    });

    const data = await response.json();
    if (!response.ok || data.error) {
      this.logger.error(`Error uploading photo to Facebook: ${JSON.stringify(data.error)}`);
      throw new Error(data.error?.message || 'Failed to publish photo to Facebook');
    }

    this.logger.log(`Successfully published photo. FB Photo ID: ${data.id}, Post ID: ${data.post_id || data.id}`);
    return data;
  }

  /**
   * Applies Meta's self-disclosure "AI info" label to a published post.
   * Uses Graph API v27.0+ because Meta introduced `is_ai_generated` on POST /{post-id} in v27.0
   * (earlier versions v22.0-v26.0 reject `is_ai_generated` with OAuth error #100).
   * Non-blocking: logs a warning instead of throwing so queue processing is never interrupted.
   */
  async markPostAsAiGenerated(postId: string, accessToken: string): Promise<boolean> {
    if (!postId) {
      this.logger.warn('markPostAsAiGenerated called with empty postId');
      return false;
    }

    const url = `https://graph.facebook.com/v27.0/${postId}`;
    const body = new URLSearchParams({
      is_ai_generated: 'true',
      access_token: accessToken,
    });

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });

      const data = await response.json();
      if (!response.ok || data.error) {
        this.logger.warn(
          `Failed to apply AI label to post ${postId}: ${JSON.stringify(data.error || data)}`,
        );
        return false;
      }

      this.logger.log(`Successfully applied AI-generated label to FB Post ID: ${postId}`);
      return true;
    } catch (err: any) {
      this.logger.warn(
        `Exception while applying AI label to post ${postId}: ${err?.message || err}`,
      );
      return false;
    }
  }

  /**
   * Upload and publish 1 to 4 photos (single photo or multi-photo post) to a Facebook Page.
   */
  async uploadMultiplePhotos(
    pageId: string,
    accessToken: string,
    images: Array<{ buffer: Buffer; filename: string }>,
    caption?: string,
  ): Promise<{ id: string; post_id?: string }> {
    if (!images.length) {
      throw new Error('At least one image is required');
    }
    if (images.length === 1) {
      return this.uploadPhoto(pageId, accessToken, images[0].buffer, caption, images[0].filename);
    }

    this.logger.log(`Uploading ${images.length} photos to Facebook Page ID: ${pageId}`);
    const photosUrl = `${this.graphApiBase}/${pageId}/photos`;
    const feedUrl = `${this.graphApiBase}/${pageId}/feed`;
    const mediaFbids: string[] = [];

    for (const img of images.slice(0, 4)) {
      const formData = new FormData();
      formData.append('access_token', accessToken);
      formData.append('published', 'false');

      let mimeType = 'image/jpeg';
      const lower = img.filename.toLowerCase();
      if (lower.endsWith('.png')) mimeType = 'image/png';
      else if (lower.endsWith('.webp')) mimeType = 'image/webp';

      formData.append(
        'source',
        new Blob([new Uint8Array(img.buffer)], { type: mimeType }),
        img.filename,
      );

      const resp = await fetch(photosUrl, { method: 'POST', body: formData });
      const data = await resp.json();
      if (!resp.ok || data.error || !data.id) {
        this.logger.error(`Error uploading unpublished photo: ${JSON.stringify(data.error || data)}`);
        throw new Error(data.error?.message || 'Failed to stage multi-photo upload');
      }
      mediaFbids.push(String(data.id));
    }

    const feedParams = new URLSearchParams();
    feedParams.append('access_token', accessToken);
    if (caption && caption.trim()) {
      feedParams.append('message', caption.trim());
    }
    mediaFbids.forEach((mediaId, idx) => {
      feedParams.append(`attached_media[${idx}]`, JSON.stringify({ media_fbid: mediaId }));
    });

    const feedResp = await fetch(feedUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: feedParams.toString(),
    });
    const feedData = await feedResp.json();
    if (!feedResp.ok || feedData.error) {
      this.logger.error(`Error publishing multi-photo post: ${JSON.stringify(feedData.error)}`);
      throw new Error(feedData.error?.message || 'Failed to publish multi-photo post');
    }

    this.logger.log(`Successfully published multi-photo post. FB Post ID: ${feedData.id}`);
    return { id: String(feedData.id), post_id: String(feedData.id) };
  }

  /**
   * Publish a text-only post to a Facebook Page feed.
   */
  async publishTextPost(
    pageId: string,
    accessToken: string,
    message: string,
  ): Promise<{ id: string }> {
    const clean = (message || '').trim();
    if (!clean) {
      throw new Error('Post message cannot be empty');
    }
    const url = `${this.graphApiBase}/${pageId}/feed`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: accessToken, message: clean }),
    });
    const data = await resp.json();
    if (!resp.ok || data.error) {
      this.logger.error(`Error publishing text post: ${JSON.stringify(data.error)}`);
      throw new Error(data.error?.message || 'Failed to publish text post to Facebook');
    }
    return { id: String(data.id) };
  }

  /**
   * A helper method to fetch Page details to verify the access token.
   */
  async verifyPageToken(pageId: string, accessToken: string): Promise<any> {
    const url = `${this.graphApiBase}/${pageId}?access_token=${accessToken}&fields=id,name,picture,access_token`;
    const response = await fetch(url);
    const data = await response.json();
    
    if (!response.ok || data.error) {
      throw new Error(data.error?.message || 'Invalid Page Access Token or Page ID');
    }
    
    return data;
  }
}
