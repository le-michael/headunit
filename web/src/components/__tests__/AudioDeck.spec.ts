import { flushPromises, mount, type DOMWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ConnectionStore } from '../../state/connection';
import { createPlayerStore, type PlayerStore } from '../../state/player';
import {
  createFakeFetch,
  createTestConnectionStore,
  makeBinaryResponse,
  makeChild,
  makeJsonResponse,
  makeSubsonicErrorEnvelope,
  type FakeFetchController,
} from '../../test/fixtures';
import AudioDeck from '../AudioDeck.vue';

function createConnectedContext(
  responses: Parameters<typeof createFakeFetch>[0] = [],
): {
  fake: FakeFetchController;
  connection: ConnectionStore;
  player: PlayerStore;
} {
  const fake = createFakeFetch(responses);
  const connection = createTestConnectionStore({
    fetch: fake.fetch,
    credentials: { username: 'alice', password: 'secret' },
  });
  const player = createPlayerStore({ connection });
  return { fake, connection, player };
}

function parseRelativeUrl(rawUrl: string): URL {
  expect(rawUrl.startsWith('/rest/')).toBe(true);
  return new URL(rawUrl, 'http://localhost');
}

function getButtonByText(
  buttons: DOMWrapper<Element>[],
  label: string,
): DOMWrapper<Element> {
  const match = buttons.find((button) => button.text().trim() === label);
  if (!match) {
    throw new Error(`Expected button with label "${label}"`);
  }
  return match;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AudioDeck', () => {
  it('renders clean idle display ("Select a track"), zero standby/status badges, safe progress max="1", and disabled seek input', () => {
    const { connection, player } = createConnectedContext();
    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      expect(wrapper.get('.deck-marquee').text()).toBe('Select a track');
      expect(wrapper.find('.deck-track-meta').exists()).toBe(false);
      expect(wrapper.findAll('.din-badge')).toHaveLength(0);
      expect(wrapper.text()).not.toContain('DECK STANDBY');
      expect(wrapper.text()).not.toContain('NO TRACK LOADED');
      expect(wrapper.text()).not.toMatch(/\b(IDLE|PAUSED|PLAYING)\b/);

      const scrubProgress = wrapper.get(
        '.deck-scrubber progress.deck-scrubber-fill',
      ).element as HTMLProgressElement;
      const seekInput = wrapper.get('input[aria-label="Seek position"]')
        .element as HTMLInputElement;

      expect(wrapper.get('.deck-scrubber-time--elapsed').text()).toBe('0:00');
      expect(wrapper.get('.deck-scrubber-time--duration').text()).toBe('0:00');
      expect(scrubProgress.getAttribute('max')).toBe('1');
      expect(scrubProgress.getAttribute('value')).toBe('0');
      expect(seekInput.disabled).toBe(true);
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('streams active track via relative /rest/stream, handles seek/volume/mute/Stop, preserves duration against NaN, and auto-advances on ended', async () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => {});
    const loadSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'load')
      .mockImplementation(() => {});

    const { connection, player } = createConnectedContext();
    const track1 = makeChild({
      id: 'tr_1',
      title: 'Night Drive',
      artist: 'Kavinsky',
      album: 'OutRun',
      suffix: 'mp3',
      contentType: 'audio/mpeg',
      bitRate: 320,
      duration: 180,
    });
    const track2 = makeChild({
      id: 'tr_2',
      title: 'Pacific',
      artist: 'Lazerhawk',
      album: 'Redline',
      suffix: 'mp3',
      contentType: 'audio/mpeg',
      bitRate: 256,
      duration: 210,
    });

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playAlbum([track1, track2], 0);
      await flushPromises();

      const audio = wrapper.get('audio').element as HTMLAudioElement;
      expect(audio.getAttribute('crossorigin')).toBe('anonymous');

      const src = audio.getAttribute('src') ?? '';
      const parsedUrl = parseRelativeUrl(src);
      expect(parsedUrl.pathname).toBe('/rest/stream');
      expect(parsedUrl.searchParams.get('id')).toBe('tr_1');
      expect(parsedUrl.searchParams.get('u')).toBe('alice');
      expect(parsedUrl.searchParams.has('t')).toBe(true);
      expect(parsedUrl.searchParams.has('s')).toBe(true);
      expect(parsedUrl.searchParams.has('apiKey')).toBe(false);
      expect(parsedUrl.searchParams.has('p')).toBe(false);
      expect(loadSpy).toHaveBeenCalledTimes(1);
      expect(playSpy).toHaveBeenCalledTimes(1);

      expect(wrapper.get('.deck-marquee').text()).toBe('Kavinsky — Night Drive');
      expect(wrapper.get('.deck-track-meta').text()).toBe('OutRun • Track 1 of 2');
      expect(wrapper.findAll('.din-badge')).toHaveLength(0);
      expect(wrapper.text()).not.toMatch(/\b(IDLE|PAUSED|PLAYING)\b/);

      expect(wrapper.get('.deck-scrubber-time--elapsed').text()).toBe('0:00');
      expect(wrapper.get('.deck-scrubber-time--duration').text()).toBe('3:00');
      expect(
        wrapper.get('.deck-scrubber-time--duration').attributes('title'),
      ).toBe('Remaining -3:00');

      const scrubProgress = wrapper.get(
        '.deck-scrubber progress.deck-scrubber-fill',
      ).element as HTMLProgressElement;
      const volumeProgress = wrapper.get('progress.deck-volume-fill')
        .element as HTMLProgressElement;
      expect(scrubProgress.value).toBe(0);
      expect(scrubProgress.max).toBe(180);
      expect(volumeProgress.value).toBeCloseTo(0.85);
      expect(volumeProgress.max).toBe(1);

      // NaN / 0 audio.duration must never overwrite Child.duration metadata.
      Object.defineProperty(audio, 'duration', {
        value: Number.NaN,
        configurable: true,
      });
      await wrapper.get('audio').trigger('loadedmetadata');
      expect(player.duration.value).toBe(180);

      // Finite positive audio.duration updates player duration.
      Object.defineProperty(audio, 'duration', {
        value: 245,
        configurable: true,
      });
      await wrapper.get('audio').trigger('loadedmetadata');
      expect(player.duration.value).toBe(245);
      expect(wrapper.get('.deck-scrubber-time--duration').text()).toBe('4:05');
      expect(scrubProgress.max).toBe(245);

      // Seek updates player.currentTime, audio.currentTime, and scrubber readout/progress.
      const seekInput = wrapper.get('input[aria-label="Seek position"]');
      await seekInput.setValue('45');
      expect(player.currentTime.value).toBe(45);
      expect(audio.currentTime).toBe(45);
      expect(wrapper.get('.deck-scrubber-time--elapsed').text()).toBe('0:45');
      expect(
        wrapper.get('.deck-scrubber-time--duration').attributes('title'),
      ).toBe('Remaining -3:20');
      expect(scrubProgress.value).toBe(45);

      // Volume & Mute update audio properties and volume progress fill.
      const volumeInput = wrapper.get('input[aria-label="Volume"]');
      await volumeInput.setValue('0.4');
      await flushPromises();
      expect(player.volume.value).toBeCloseTo(0.4);
      expect(audio.volume).toBeCloseTo(0.4);
      expect(volumeProgress.value).toBeCloseTo(0.4);
      expect(wrapper.get('.deck-volume-pct').text()).toBe('40%');

      await getButtonByText(wrapper.findAll('button'), 'Mute').trigger('click');
      await flushPromises();
      expect(player.muted.value).toBe(true);
      expect(audio.muted).toBe(true);
      expect(volumeProgress.value).toBe(0);
      expect(wrapper.text()).toContain('Unmute');

      // Stop pauses, resets currentTime = 0, keeps queue and src intact.
      await getButtonByText(wrapper.findAll('button'), 'Stop').trigger('click');
      await flushPromises();
      expect(pauseSpy).toHaveBeenCalled();
      expect(audio.currentTime).toBe(0);
      expect(player.isPlaying.value).toBe(false);
      expect(player.currentTime.value).toBe(0);
      expect(player.queue.value).toHaveLength(2);
      expect(audio.hasAttribute('src')).toBe(true);

      // Resume playback, then ended auto-advances to track2.
      await getButtonByText(wrapper.findAll('button'), 'Play').trigger('click');
      await flushPromises();
      expect(player.isPlaying.value).toBe(true);

      await wrapper.get('audio').trigger('ended');
      await flushPromises();
      expect(player.currentTrack.value?.id).toBe('tr_2');
      expect(wrapper.get('.deck-track-meta').text()).toBe('Redline • Track 2 of 2');
      const nextUrl = parseRelativeUrl(audio.getAttribute('src') ?? '');
      expect(nextUrl.searchParams.get('id')).toBe('tr_2');

      // Prev navigates back to track1.
      await getButtonByText(wrapper.findAll('button'), 'Prev').trigger('click');
      await flushPromises();
      expect(player.currentTrack.value?.id).toBe('tr_1');
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('handles NotAllowedError, AbortError, and stale play rejections without raising a stream fault', async () => {
    let rejectTrack2Play: ((reason?: unknown) => void) | undefined;
    const deferredTrack2Play = new Promise<void>((_, reject) => {
      rejectTrack2Play = reject;
    });

    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('Autoplay blocked', 'NotAllowedError'))
      .mockRejectedValueOnce(new DOMException('Load aborted', 'AbortError'))
      .mockReturnValueOnce(deferredTrack2Play)
      .mockResolvedValueOnce(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const { connection, player } = createConnectedContext();
    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playTrack(makeChild({ id: 'tr_autoplay' }));
      await flushPromises();
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(player.isPlaying.value).toBe(false);
      expect(player.streamError.value).toBeNull();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);

      await getButtonByText(wrapper.findAll('button'), 'Play').trigger('click');
      await flushPromises();
      expect(playSpy).toHaveBeenCalledTimes(2);
      expect(player.streamError.value).toBeNull();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);

      // Switch to Track 2 (pending rejection) then immediately to Track 3 (resolves).
      player.playTrack(makeChild({ id: 'tr_2', title: 'Track 2' }));
      await flushPromises();
      player.playTrack(makeChild({ id: 'tr_3', title: 'Track 3' }));
      await flushPromises();

      rejectTrack2Play!(
        new DOMException('Unsupported source', 'NotSupportedError'),
      );
      await flushPromises();

      expect(player.currentTrack.value?.id).toBe('tr_3');
      expect(player.isPlaying.value).toBe(true);
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('diagnoses <audio @error> via probeStream with friendly user messages and zero protocol jargon', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const { fake, connection, player } = createConnectedContext([
      // 1. 206 audio/flac -> unsupported browser format
      makeBinaryResponse(new Uint8Array([0x66, 0x4c, 0x61, 0x43]), {
        status: 206,
        statusText: 'Partial Content',
        contentType: 'audio/flac',
      }),
      // 2. 200 audio/ogg -> unsupported browser format
      makeBinaryResponse(new Uint8Array([0x4f, 0x67, 0x67, 0x53]), {
        status: 200,
        statusText: 'OK',
        contentType: 'audio/ogg',
      }),
      // 3. Subsonic error 40 -> friendly session expired error
      makeJsonResponse(makeSubsonicErrorEnvelope(40, 'Wrong username or password')),
      // 4. Subsonic error 70 -> friendly unable to play error
      makeJsonResponse(makeSubsonicErrorEnvelope(70, 'Track not found')),
      // 5. Network failure -> friendly unable to play error
      new TypeError('Failed to fetch'),
    ]);

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      // 1. 206 audio/flac
      player.playTrack(makeChild({ id: 'tr_flac' }));
      await flushPromises();
      await wrapper.get('audio').trigger('error');
      await flushPromises();

      expect(fake.requests).toHaveLength(1);
      expect(fake.requests[0].headers.Range ?? fake.requests[0].headers.range).toBe(
        'bytes=0-1023',
      );
      expect(player.streamError.value?.kind).toBe('codec');
      expect(wrapper.get('[role="alert"]').text()).toBe(
        "This audio format isn't supported by your browser.",
      );

      // 2. 200 audio/ogg
      player.playTrack(makeChild({ id: 'tr_ogg' }));
      await flushPromises();
      await wrapper.get('audio').trigger('error');
      await flushPromises();

      expect(player.streamError.value?.kind).toBe('codec');
      expect(wrapper.get('[role="alert"]').text()).toBe(
        "This audio format isn't supported by your browser.",
      );

      // 3. Subsonic 40
      player.playTrack(makeChild({ id: 'tr_auth_err' }));
      await flushPromises();
      await wrapper.get('audio').trigger('error');
      await flushPromises();

      const authAlert = wrapper.get('[role="alert"]').text();
      expect(authAlert).toBe('Session expired. Please sign in again.');
      expect(authAlert).not.toContain('40');
      expect(authAlert).not.toMatch(/subsonic/i);

      // 4. Subsonic 70
      player.playTrack(makeChild({ id: 'tr_missing' }));
      await flushPromises();
      await wrapper.get('audio').trigger('error');
      await flushPromises();

      const missingAlert = wrapper.get('[role="alert"]').text();
      expect(missingAlert).toBe('Unable to play this track.');
      expect(missingAlert).not.toContain('70');
      expect(missingAlert).not.toMatch(/subsonic/i);

      // 5. Network error
      player.playTrack(makeChild({ id: 'tr_net_err' }));
      await flushPromises();
      await wrapper.get('audio').trigger('error');
      await flushPromises();

      const netAlert = wrapper.get('[role="alert"]').text();
      expect(netAlert).toBe('Unable to play this track.');
      expect(netAlert).not.toContain('Failed to fetch');
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('clears streamError and performs a fresh audio.load() and play() when Play is pressed after an error', async () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const loadSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'load')
      .mockImplementation(() => {});

    const { connection, player } = createConnectedContext([
      makeJsonResponse(makeSubsonicErrorEnvelope(70, 'Track not found')),
    ]);

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playTrack(makeChild({ id: 'tr_retry', title: 'Retry Track' }));
      await flushPromises();

      await wrapper.get('audio').trigger('error');
      await flushPromises();

      expect(player.streamError.value?.code).toBe(70);
      expect(player.isPlaying.value).toBe(false);
      expect(wrapper.get('[role="alert"]').text()).toBe(
        'Unable to play this track.',
      );

      const loadCallsBeforeRetry = loadSpy.mock.calls.length;
      const playCallsBeforeRetry = playSpy.mock.calls.length;

      await getButtonByText(wrapper.findAll('button'), 'Play').trigger('click');
      await flushPromises();

      expect(player.streamError.value).toBeNull();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(player.isPlaying.value).toBe(true);
      expect(loadSpy.mock.calls.length).toBeGreaterThan(loadCallsBeforeRetry);
      expect(playSpy.mock.calls.length).toBeGreaterThan(playCallsBeforeRetry);
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('aborts active probe and wipes <audio src> on player.clearQueue()', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => {});
    const loadSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'load')
      .mockImplementation(() => {});

    let capturedSignal: AbortSignal | undefined;
    let resolveProbe: ((response: Response) => void) | undefined;
    const deferredFetch: typeof globalThis.fetch = (_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveProbe = resolve;
      });
    };

    const connection = createTestConnectionStore({ fetch: deferredFetch });
    const player = createPlayerStore({ connection });

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playTrack(makeChild({ id: 'tr_clear' }));
      await flushPromises();

      const audio = wrapper.get('audio').element as HTMLAudioElement;
      expect(audio.hasAttribute('src')).toBe(true);

      await wrapper.get('audio').trigger('error');
      await flushPromises();
      expect(capturedSignal).toBeDefined();
      expect(capturedSignal!.aborted).toBe(false);

      const loadCallsBeforeClear = loadSpy.mock.calls.length;

      player.clearQueue();
      await flushPromises();

      expect(capturedSignal!.aborted).toBe(true);
      expect(pauseSpy).toHaveBeenCalled();
      expect(loadSpy.mock.calls.length).toBeGreaterThan(loadCallsBeforeClear);
      expect(audio.hasAttribute('src')).toBe(false);
      expect(wrapper.get('.deck-marquee').text()).toBe('Select a track');

      // Settling the aborted deferred probe must not surface a stale streamError.
      resolveProbe!(
        makeJsonResponse(makeSubsonicErrorEnvelope(70, 'Track not found')),
      );
      await flushPromises();

      expect(player.streamError.value).toBeNull();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('synchronously calls player.clearQueue(), pauses, and wipes <audio src> on connection.signOut()', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => {});
    const loadSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'load')
      .mockImplementation(() => {});

    const { connection, player } = createConnectedContext();
    const track1 = makeChild({ id: 'tr_1', title: 'Track One' });
    const track2 = makeChild({ id: 'tr_2', title: 'Track Two' });

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playAlbum([track1, track2], 0);
      await flushPromises();

      const audio = wrapper.get('audio').element as HTMLAudioElement;
      expect(audio.hasAttribute('src')).toBe(true);
      const loadCountBeforeSignOut = loadSpy.mock.calls.length;

      // Synchronous teardown check immediately after signOut().
      connection.signOut();

      expect(pauseSpy).toHaveBeenCalled();
      expect(loadSpy.mock.calls.length).toBeGreaterThan(loadCountBeforeSignOut);
      expect(audio.hasAttribute('src')).toBe(false);
      expect(player.queue.value).toHaveLength(0);
      expect(player.currentTrack.value).toBeNull();
      expect(player.isPlaying.value).toBe(false);

      await flushPromises();
      expect(wrapper.get('.deck-marquee').text()).toBe('Select a track');
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('emits audio-element with its mounted HTMLAudioElement on mount and null on unmount', () => {
    const { connection, player } = createConnectedContext();
    const receivedElements: Array<HTMLAudioElement | null> = [];
    const wrapper = mount(AudioDeck, {
      props: {
        connection,
        player,
        'onAudio-element': (element: HTMLAudioElement | null) => {
          receivedElements.push(element);
        },
      },
    });
    let isUnmounted = false;

    try {
      const audioEl = wrapper.get('audio').element;
      expect(audioEl).toBeInstanceOf(HTMLAudioElement);
      expect(wrapper.emitted('audio-element')).toEqual([[audioEl]]);
      expect(receivedElements).toEqual([audioEl]);

      wrapper.unmount();
      isUnmounted = true;
      expect(receivedElements).toEqual([audioEl, null]);
    } finally {
      if (!isUnmounted) {
        wrapper.unmount();
      }
      player.dispose();
    }
  });
});
