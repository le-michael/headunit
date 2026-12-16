import { flushPromises, mount, type DOMWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConnectionStore, type ConnectionStore } from '../../state/connection';
import { createPlayerStore, type PlayerStore } from '../../state/player';
import {
  createFakeFetch,
  createMemoryStorage,
  makeBinaryResponse,
  makeChild,
  makeJsonResponse,
  makeSubsonicErrorEnvelope,
  makeSubsonicXmlError,
  makeXmlResponse,
  type FakeFetchController,
} from '../../test/fixtures';
import AudioDeck from '../AudioDeck.vue';
import QueuePanel from '../QueuePanel.vue';

function createConnectedContext(
  responses: Parameters<typeof createFakeFetch>[0] = [],
): {
  fake: FakeFetchController;
  connection: ConnectionStore;
  player: PlayerStore;
} {
  const fake = createFakeFetch(responses);
  const connection = createConnectionStore({
    storage: createMemoryStorage(),
    fetch: fake.fetch,
  });
  connection.connect({
    serverUrl: 'http://localhost:4533',
    auth: { mode: 'apiKey', apiKey: 'hu_test_secret_key' },
  });
  const player = createPlayerStore({ connection });
  return { fake, connection, player };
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
  it('streams active track via /rest/stream, handles seek/volume/mute/Stop, preserves metadata duration against NaN, and auto-advances on ended', async () => {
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
      suffix: 'mp3',
      contentType: 'audio/mpeg',
      bitRate: 320,
      duration: 180,
    });
    const track2 = makeChild({
      id: 'tr_2',
      title: 'Pacific',
      artist: 'Lazerhawk',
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
      expect(src).toContain('http://localhost:4533/rest/stream?');
      const parsedUrl = new URL(src);
      expect(parsedUrl.searchParams.get('id')).toBe('tr_1');
      expect(parsedUrl.searchParams.get('apiKey')).toBe('hu_test_secret_key');
      expect(loadSpy).toHaveBeenCalledTimes(1);
      expect(playSpy).toHaveBeenCalledTimes(1);

      expect(wrapper.text()).toContain('Kavinsky — Night Drive');
      expect(wrapper.text()).toContain('mp3');
      expect(wrapper.text()).toContain('320 kbps');
      expect(wrapper.get('.deck-scrubber-time--elapsed').text()).toBe('0:00');
      expect(wrapper.get('.deck-scrubber-time--duration').text()).toBe('3:00');
      expect(
        wrapper.get('.deck-scrubber-time--duration').attributes('title'),
      ).toBe('Remaining -3:00');
      expect(wrapper.text()).toContain('1/2');

      const scrubProgress = wrapper.get(
        '.deck-scrubber progress.deck-scrubber-fill',
      ).element as HTMLProgressElement;
      const volumeProgress = wrapper.get('progress.deck-volume-fill')
        .element as HTMLProgressElement;
      expect(scrubProgress.value).toBe(0);
      expect(scrubProgress.max).toBe(180);
      expect(volumeProgress.value).toBeCloseTo(0.85);
      expect(volumeProgress.max).toBe(1);

      // NaN / 0 audio.duration must never overwrite Child.duration metadata
      Object.defineProperty(audio, 'duration', {
        value: Number.NaN,
        configurable: true,
      });
      await wrapper.get('audio').trigger('loadedmetadata');
      expect(player.duration.value).toBe(180);

      // Finite positive audio.duration updates player duration
      Object.defineProperty(audio, 'duration', {
        value: 245,
        configurable: true,
      });
      await wrapper.get('audio').trigger('loadedmetadata');
      expect(player.duration.value).toBe(245);
      expect(wrapper.get('.deck-scrubber-time--elapsed').text()).toBe('0:00');
      expect(wrapper.get('.deck-scrubber-time--duration').text()).toBe('4:05');
      expect(
        wrapper.get('.deck-scrubber-time--duration').attributes('title'),
      ).toBe('Remaining -4:05');
      expect(scrubProgress.value).toBe(0);
      expect(scrubProgress.max).toBe(245);

      // Seek updates player.currentTime, audio.currentTime, and scrubber readout/progress
      const seekInput = wrapper.get('input[aria-label="Seek position"]');
      await seekInput.setValue('45');
      expect(player.currentTime.value).toBe(45);
      expect(audio.currentTime).toBe(45);
      expect(wrapper.get('.deck-scrubber-time--elapsed').text()).toBe('0:45');
      expect(wrapper.get('.deck-scrubber-time--duration').text()).toBe('4:05');
      expect(
        wrapper.get('.deck-scrubber-time--duration').attributes('title'),
      ).toBe('Remaining -3:20');
      expect(scrubProgress.value).toBe(45);
      expect(scrubProgress.max).toBe(245);

      // Volume & Mute update audio properties and volume progress fill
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

      // Stop pauses, resets currentTime = 0, keeps queue and src intact
      await getButtonByText(wrapper.findAll('button'), 'Stop').trigger('click');
      await flushPromises();
      expect(pauseSpy).toHaveBeenCalled();
      expect(audio.currentTime).toBe(0);
      expect(player.isPlaying.value).toBe(false);
      expect(player.currentTime.value).toBe(0);
      expect(player.queue.value).toHaveLength(2);
      expect(audio.hasAttribute('src')).toBe(true);

      // Resume playback, then ended auto-advances to track2
      await getButtonByText(wrapper.findAll('button'), 'Play').trigger('click');
      await flushPromises();
      expect(player.isPlaying.value).toBe(true);

      await wrapper.get('audio').trigger('ended');
      await flushPromises();
      expect(player.currentTrack.value?.id).toBe('tr_2');
      const nextUrl = new URL(audio.getAttribute('src') ?? '');
      expect(nextUrl.searchParams.get('id')).toBe('tr_2');
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('handles NotAllowedError and AbortError from audio.play() without raising a stream fault', async () => {
    const notAllowed = new DOMException('Autoplay blocked', 'NotAllowedError');
    const abortErr = new DOMException('Load aborted', 'AbortError');
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(notAllowed)
      .mockRejectedValueOnce(abortErr);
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

      // Trigger AbortError on play() — should be silently ignored without resetting playing
      await getButtonByText(wrapper.findAll('button'), 'Play').trigger('click');
      await flushPromises();
      expect(playSpy).toHaveBeenCalledTimes(2);
      expect(player.streamError.value).toBeNull();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('resets transport to paused on NotSupportedError from audio.play() and ignores stale play rejections after track switch', async () => {
    let rejectTrack2Play: ((reason?: unknown) => void) | undefined;
    const deferredTrack2Play = new Promise<void>((_, reject) => {
      rejectTrack2Play = reject;
    });

    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(
        new DOMException('Unsupported source', 'NotSupportedError'),
      )
      .mockReturnValueOnce(deferredTrack2Play)
      .mockResolvedValueOnce(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const { connection, player } = createConnectedContext();
    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playTrack(makeChild({ id: 'tr_unsupported', title: 'Track 1' }));
      await flushPromises();

      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(player.isPlaying.value).toBe(false);
      expect(getButtonByText(wrapper.findAll('button'), 'Play').exists()).toBe(
        true,
      );

      // Switch to Track 2 (pending play rejection) then immediately to Track 3 (resolves).
      player.playTrack(makeChild({ id: 'tr_2', title: 'Track 2' }));
      await flushPromises();
      expect(playSpy).toHaveBeenCalledTimes(2);

      player.playTrack(makeChild({ id: 'tr_3', title: 'Track 3' }));
      await flushPromises();
      expect(playSpy).toHaveBeenCalledTimes(3);
      expect(player.currentTrack.value?.id).toBe('tr_3');
      expect(player.isPlaying.value).toBe(true);

      // Late rejection from Track 2 must not pause Track 3.
      rejectTrack2Play!(
        new DOMException('Unsupported source', 'NotSupportedError'),
      );
      await flushPromises();

      expect(player.currentTrack.value?.id).toBe('tr_3');
      expect(player.isPlaying.value).toBe(true);
      expect(getButtonByText(wrapper.findAll('button'), 'Pause').exists()).toBe(
        true,
      );
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('clears streamError and performs a fresh audio.load() and play() when Play is pressed after a stream error', async () => {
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
      expect(wrapper.get('[role="alert"]').text()).toContain(
        'Subsonic error 70: Track not found',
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
      const audio = wrapper.get('audio').element as HTMLAudioElement;
      expect(new URL(audio.getAttribute('src') ?? '').searchParams.get('id')).toBe(
        'tr_retry',
      );
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('diagnoses HTTP-200 JSON Subsonic errors (70 and 44) via Range probeRaw on <audio> error', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const { fake, connection, player } = createConnectedContext([
      makeJsonResponse(makeSubsonicErrorEnvelope(70, 'Track not found')),
      makeJsonResponse(makeSubsonicErrorEnvelope(44, 'Invalid API key')),
    ]);

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playTrack(makeChild({ id: 'tr_missing' }));
      await flushPromises();

      await wrapper.get('audio').trigger('error');
      await flushPromises();

      expect(fake.requests).toHaveLength(1);
      const probeReq = fake.requests[0];
      expect(probeReq.method).toBe('GET');
      expect(probeReq.headers.Range ?? probeReq.headers.range).toBe('bytes=0-1023');
      const probeUrl = new URL(probeReq.url);
      expect(probeUrl.pathname).toBe('/rest/stream');
      expect(probeUrl.searchParams.get('id')).toBe('tr_missing');
      expect(probeUrl.searchParams.get('f')).toBe('json');

      expect(player.isPlaying.value).toBe(false);
      expect(player.streamError.value).toEqual({
        kind: 'subsonic',
        code: 70,
        message: 'Subsonic error 70: Track not found',
        trackId: 'tr_missing',
      });
      expect(wrapper.get('[role="alert"]').text()).toContain(
        'Subsonic error 70: Track not found',
      );

      // Second track returning Subsonic error 44
      player.playTrack(makeChild({ id: 'tr_badkey' }));
      await flushPromises();
      await wrapper.get('audio').trigger('error');
      await flushPromises();

      expect(player.streamError.value).toEqual({
        kind: 'subsonic',
        code: 44,
        message: 'Subsonic error 44: Invalid API key',
        trackId: 'tr_badkey',
      });
      expect(wrapper.get('[role="alert"]').text()).toContain(
        'Subsonic error 44: Invalid API key',
      );
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('diagnoses XML Subsonic error 40 via Range probeRaw on <audio> error', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const { connection, player } = createConnectedContext([
      makeXmlResponse(makeSubsonicXmlError(40, 'Wrong username or password')),
    ]);

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playTrack(makeChild({ id: 'tr_xml_err' }));
      await flushPromises();

      await wrapper.get('audio').trigger('error');
      await flushPromises();

      expect(player.streamError.value).toEqual({
        kind: 'subsonic',
        code: 40,
        message: 'Subsonic error 40: Wrong username or password',
        trackId: 'tr_xml_err',
      });
      expect(wrapper.get('[role="alert"]').text()).toContain(
        'Subsonic error 40: Wrong username or password',
      );
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('diagnoses HTTP 206 audio/flac probe response as a browser codec limitation naming suffix and contentType', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const { connection, player } = createConnectedContext([
      makeBinaryResponse(new Uint8Array([0x66, 0x4c, 0x61, 0x43]), {
        status: 206,
        statusText: 'Partial Content',
        contentType: 'audio/flac',
      }),
    ]);

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playTrack(
        makeChild({
          id: 'tr_flac',
          suffix: 'flac',
          contentType: 'audio/flac',
        }),
      );
      await flushPromises();

      await wrapper.get('audio').trigger('error');
      await flushPromises();

      expect(player.streamError.value?.kind).toBe('codec');
      const alertText = wrapper.get('[role="alert"]').text();
      expect(alertText).toContain('flac');
      expect(alertText).toContain('audio/flac');
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('falls back to network/CORS error message when diagnostic probe rejects', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const { connection, player } = createConnectedContext([
      new TypeError('Failed to fetch'),
    ]);

    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      player.playTrack(makeChild({ id: 'tr_net_err' }));
      await flushPromises();

      await wrapper.get('audio').trigger('error');
      await flushPromises();

      expect(player.streamError.value?.kind).toBe('network');
      expect(wrapper.get('[role="alert"]').text()).toContain('Failed to fetch');
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });

  it('wipes <audio> src and aborts active probe when Clear Queue sets currentTrack to null while connected', async () => {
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

    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: deferredFetch,
    });
    connection.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'hu_test_secret_key' },
    });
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
      expect(wrapper.text()).toContain('NO TRACK LOADED');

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

  it('synchronously pauses, removes src attribute, calls load(), and resets queue on connection.disconnect()', async () => {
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

    const deckWrapper = mount(AudioDeck, {
      props: { connection, player },
    });
    const queueWrapper = mount(QueuePanel, {
      props: { connection, player },
    });

    try {
      player.playAlbum([track1, track2], 0);
      await flushPromises();

      const audio = deckWrapper.get('audio').element as HTMLAudioElement;
      expect(audio.hasAttribute('src')).toBe(true);
      const loadCountBeforeDisconnect = loadSpy.mock.calls.length;

      // Synchronous teardown check immediately after disconnect()
      connection.disconnect();

      expect(pauseSpy).toHaveBeenCalled();
      expect(loadSpy.mock.calls.length).toBeGreaterThan(loadCountBeforeDisconnect);
      expect(audio.hasAttribute('src')).toBe(false);
      expect(player.queue.value).toHaveLength(0);
      expect(player.currentTrack.value).toBeNull();
      expect(player.isPlaying.value).toBe(false);

      await flushPromises();
      expect(queueWrapper.text()).toContain('Playlist Queue');
    } finally {
      deckWrapper.unmount();
      queueWrapper.unmount();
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

  it('binds safe progress max="1" and disables seek input when idle with no loaded track', () => {
    const { connection, player } = createConnectedContext();
    const wrapper = mount(AudioDeck, {
      props: { connection, player },
    });

    try {
      const scrubProgress = wrapper.get(
        '.deck-scrubber progress.deck-scrubber-fill',
      ).element as HTMLProgressElement;
      const seekInput = wrapper.get('input[aria-label="Seek position"]')
        .element as HTMLInputElement;

      expect(wrapper.get('.deck-scrubber-time--elapsed').text()).toBe('0:00');
      expect(wrapper.get('.deck-scrubber-time--duration').text()).toBe('0:00');
      expect(scrubProgress.getAttribute('max')).toBe('1');
      expect(scrubProgress.getAttribute('value')).toBe('0');
      expect(scrubProgress.max).toBe(1);
      expect(scrubProgress.value).toBe(0);
      expect(seekInput.disabled).toBe(true);
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });
});

describe('QueuePanel', () => {
  it('renders standby placeholder when disconnected and supports Play, Info, Remove, and Clear Queue when connected', async () => {
    const fake = createFakeFetch();
    const connection = createConnectionStore({
      storage: createMemoryStorage(),
      fetch: fake.fetch,
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(QueuePanel, {
      props: { connection, player },
    });

    try {
      await flushPromises();

      expect(wrapper.find('.lcd-placeholder').exists()).toBe(true);
      expect(wrapper.text()).toContain('Playlist Queue');

      connection.connect({
        serverUrl: 'http://localhost:4533',
        auth: { mode: 'apiKey', apiKey: 'hu_test_secret_key' },
      });
      await flushPromises();

      expect(wrapper.text()).toContain('QUEUE EMPTY');

      const track1 = makeChild({ id: 'tr_1', title: 'First Song', artist: 'Artist A' });
      const track2 = makeChild({ id: 'tr_2', title: 'Second Song', artist: 'Artist B' });
      const track3 = makeChild({ id: 'tr_3', title: 'Third Song', artist: 'Artist C' });
      player.playAlbum([track1, track2, track3], 0);
      await flushPromises();

      const rows = wrapper.findAll('.queue-list .lib-row');
      expect(rows).toHaveLength(3);
      expect(rows[0].classes()).toContain('lib-row--active');
      expect(rows[1].classes()).not.toContain('lib-row--active');

      // Jump to second track via Play button
      await getButtonByText(rows[1].findAll('button'), 'Play').trigger('click');
      await flushPromises();
      expect(player.currentIndex.value).toBe(1);
      expect(player.currentTrack.value?.id).toBe('tr_2');
      expect(wrapper.findAll('.queue-list .lib-row')[1].classes()).toContain(
        'lib-row--active',
      );

      // Emit inspect-song via Info button
      await getButtonByText(rows[2].findAll('button'), 'Info').trigger('click');
      expect(wrapper.emitted('inspect-song')).toEqual([['tr_3']]);

      // Remove first track — current track shifts index cleanly
      await getButtonByText(
        wrapper.findAll('.queue-list .lib-row')[0].findAll('button'),
        'Remove',
      ).trigger('click');
      await flushPromises();
      expect(player.queue.value.map((t) => t.id)).toEqual(['tr_2', 'tr_3']);
      expect(player.currentIndex.value).toBe(0);
      expect(player.currentTrack.value?.id).toBe('tr_2');

      // Clear Queue empties the queue
      await getButtonByText(wrapper.findAll('button'), 'Clear Queue').trigger('click');
      await flushPromises();
      expect(player.queue.value).toHaveLength(0);
      expect(wrapper.text()).toContain('QUEUE EMPTY');
    } finally {
      wrapper.unmount();
      player.dispose();
    }
  });
});
