import { BadRequestException } from '@nestjs/common';
import type { UploadedFileLike } from '../uploads/uploads.service';
import { extensionFor, isDataUrl, parseDataUrl } from './inline-images';
import { InlineImagesService } from './inline-images.service';

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_URL = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;

describe('inline image helpers', () => {
  it('recognises data URLs only', () => {
    expect(isDataUrl(PNG_URL)).toBe(true);
    expect(isDataUrl('https://example.com/a.png')).toBe(false);
    expect(isDataUrl(undefined)).toBe(false);
    expect(isDataUrl(42)).toBe(false);
  });

  it('decodes a base64 data URL', () => {
    const parsed = parseDataUrl(PNG_URL);
    expect(parsed?.mimeType).toBe('image/png');
    expect(parsed?.buffer.equals(PNG_BYTES)).toBe(true);
  });

  it('accepts extra parameters before ;base64', () => {
    const url = `data:image/jpeg;name=x.jpg;base64,${PNG_BYTES.toString('base64')}`;
    expect(parseDataUrl(url)?.mimeType).toBe('image/jpeg');
  });

  it('rejects anything that is not a well-formed base64 data URL', () => {
    expect(parseDataUrl('https://example.com/a.png')).toBeNull();
    expect(parseDataUrl('data:image/png,rawtext')).toBeNull();
    expect(parseDataUrl('data:image/png;base64,')).toBeNull();
    expect(parseDataUrl('data:image/png;base64,@@@not base64!!')).toBeNull();
    expect(parseDataUrl('data:;base64,AAAA')).toBeNull();
  });

  it('maps mime types to extensions', () => {
    expect(extensionFor('image/png')).toBe('.png');
    expect(extensionFor('image/jpeg')).toBe('.jpg');
    expect(extensionFor('image/gif')).toBe('.gif');
    expect(extensionFor('image/webp')).toBe('.webp');
    expect(extensionFor('video/mp4')).toBe('.mp4');
    expect(extensionFor('audio/mpeg')).toBe('.mp3');
    expect(extensionFor('application/x-unknown')).toBe('.bin');
  });
});

describe('InlineImagesService.extractFromRows', () => {
  const makeService = (save: jest.Mock) =>
    new InlineImagesService({ save } as never, null as never);

  it('uploads a data URL and swaps in the uploaded url', async () => {
    const save = jest
      .fn()
      .mockResolvedValue({ url: 'http://api/uploads/x.png', name: 'x' });
    const service = makeService(save);

    const { rows, rewritten } = await service.extractFromRows([
      { id: 'a', props: { url: PNG_URL, caption: 'hi' } },
    ]);

    expect(save).toHaveBeenCalledTimes(1);
    const [[file]] = save.mock.calls as [UploadedFileLike][];
    expect(file.originalname).toMatch(/^pasted-[0-9a-f-]{36}\.png$/);
    expect(file.mimetype).toBe('image/png');
    expect(file.size).toBe(PNG_BYTES.length);
    expect(file.buffer.equals(PNG_BYTES)).toBe(true);

    expect(rows[0].props).toEqual({
      url: 'http://api/uploads/x.png',
      caption: 'hi',
    });
    expect(rewritten).toEqual({
      a: { url: 'http://api/uploads/x.png', caption: 'hi' },
    });
  });

  it('leaves rows without a data URL alone', async () => {
    const save = jest.fn();
    const service = makeService(save);
    const input = [
      { id: 'a', props: { url: 'https://example.com/a.png' } },
      { id: 'b', props: {} },
    ];

    const { rows, rewritten } = await service.extractFromRows(input);

    expect(save).not.toHaveBeenCalled();
    expect(rows[0]).toBe(input[0]);
    expect(rows[1]).toBe(input[1]);
    expect(rewritten).toEqual({});
  });

  it('uploads identical data URLs once and keeps the order', async () => {
    const save = jest
      .fn()
      .mockResolvedValue({ url: 'http://api/uploads/one.png', name: 'x' });
    const service = makeService(save);

    const { rows, rewritten } = await service.extractFromRows([
      { id: 'a', props: { url: PNG_URL } },
      { id: 'b', props: { url: 'https://example.com/b.png' } },
      { id: 'c', props: { url: PNG_URL } },
    ]);

    expect(save).toHaveBeenCalledTimes(1);
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(rows[0].props.url).toBe('http://api/uploads/one.png');
    expect(rows[1].props.url).toBe('https://example.com/b.png');
    expect(rows[2].props.url).toBe('http://api/uploads/one.png');
    expect(Object.keys(rewritten).sort()).toEqual(['a', 'c']);
  });

  it('keeps the row inline when the upload throws', async () => {
    const save = jest
      .fn()
      .mockRejectedValue(new BadRequestException('Unsupported file type'));
    const service = makeService(save);
    const input = [{ id: 'a', props: { url: PNG_URL } }];

    const { rows, rewritten } = await service.extractFromRows(input);

    expect(rows[0]).toBe(input[0]);
    expect(rows[0].props.url).toBe(PNG_URL);
    expect(rewritten).toEqual({});
  });
});
