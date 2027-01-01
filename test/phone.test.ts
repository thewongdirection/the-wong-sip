import type { TokenResult } from '../src/web/connection';
import type { HangupInfo } from '../src/web/callStatus';
import { LIMIT_WARNING_MS, MAX_CALL_MS, Phone, TOKEN_MAX_AGE_MS, type PhoneView, type RtcCall, type RtcClient } from '../src/web/phone';

class FakeCall implements RtcCall {
  hangup = vi.fn();
  dtmf = vi.fn();
  muteAudio = vi.fn();
  unmuteAudio = vi.fn();
  setOutgoingTrack = vi.fn();
  constructor(readonly id: string) {}
}

class FakeClient implements RtcClient {
  handlers = new Map<string, ((payload: unknown) => void)[]>();
  calls: FakeCall[] = [];
  newCallOptions: unknown[] = [];
  connect = vi.fn(async () => {
    if (this.connectFails) throw new Error('socket refused');
    if (this.autoReady) queueMicrotask(() => this.emit('telnyx.ready'));
  });
  disconnect = vi.fn(async () => undefined);
  constructor(
    private readonly autoReady = true,
    private readonly connectFails = false,
  ) {}

  on(event: string, handler: (payload: unknown) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }
  emit(event: string, payload?: unknown) {
    for (const handler of this.handlers.get(event) ?? []) handler(payload);
  }
  newCall(options: unknown): RtcCall {
    this.newCallOptions.push(options);
    const call = new FakeCall(`call-${this.calls.length + 1}`);
    this.calls.push(call);
    return call;
  }
  update(call: FakeCall, state: string, cause?: string, sip: Omit<HangupInfo, 'cause'> = {}) {
    this.emit('telnyx.notification', { type: 'callUpdate', call: { id: call.id, state, cause, ...sip } });
  }
}

interface Setup {
  phone: Phone;
  clients: FakeClient[];
  views: PhoneView[];
  getToken: ReturnType<typeof vi.fn<() => Promise<TokenResult>>>;
  clock: { now: number };
}

function setup(options: { token?: TokenResult; autoReady?: boolean; connectFails?: boolean } = {}): Setup {
  const clients: FakeClient[] = [];
  const views: PhoneView[] = [];
  const clock = { now: 1_000_000 };
  const getToken = vi.fn(async (): Promise<TokenResult> => options.token ?? { ok: true, token: 'fake.login.token' });
  const phone = new Phone({
    getToken,
    createClient: () => {
      const client = new FakeClient(options.autoReady ?? true, options.connectFails);
      clients.push(client);
      return client;
    },
    onChange: (view) => views.push(view),
    now: () => clock.now,
    readyTimeoutMs: 1000,
  });
  return { phone, clients, views, getToken, clock };
}

function clientAt(s: Setup, index: number): FakeClient {
  const client = s.clients[index];
  if (!client) throw new Error(`No client ${index}`);
  return client;
}

async function dialled(s: Setup, number = '+81 3 1234 5678') {
  await s.phone.dial(number);
  const client = s.clients.at(-1)!;
  return { client, call: client.calls.at(-1)! };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Phone', () => {
  it('starts idle', () => {
    expect(setup().phone.current).toMatchObject({ phase: 'idle', message: 'Ready.', isError: false });
  });

  it('refuses an invalid number without fetching a token', async () => {
    const s = setup();
    await s.phone.dial('03 1234 5678');
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true });
    expect(s.getToken).not.toHaveBeenCalled();
  });

  it('logs in, places the call and follows it through to the end', async () => {
    const s = setup({ token: { ok: true, token: 't', callerNumber: '+6531234567' } });
    const { client, call } = await dialled(s);

    expect(s.views[0]).toMatchObject({ phase: 'connecting', number: '+81312345678' });
    expect(client.newCallOptions[0]).toEqual({
      destinationNumber: '+81312345678',
      callerNumber: '+6531234567',
      audio: true,
      video: false,
    });
    expect(s.phone.current).toMatchObject({ phase: 'calling', message: 'Calling +81312345678…' });

    client.update(call, 'ringing');
    expect(s.phone.current.phase).toBe('ringing');

    s.clock.now += 500;
    client.update(call, 'active');
    expect(s.phone.current).toMatchObject({ phase: 'active', message: 'Connected.', answeredAt: s.clock.now });

    client.update(call, 'hangup', 'USER_BUSY');
    expect(s.phone.current).toMatchObject({ phase: 'idle', message: 'The line is busy.' });
  });

  it('leaves out the caller number when the server has none', async () => {
    const s = setup();
    const { client } = await dialled(s);
    expect(client.newCallOptions[0]).not.toHaveProperty('callerNumber');
  });

  it('explains a Singapore call that Telnyx cannot route, and is ready to dial again', async () => {
    const s = setup({ token: { ok: true, token: 'fake.login.token', callerNumber: '+6591234567' } });
    await s.phone.dial('+65 6123 4567');
    const client = clientAt(s, 0);
    client.update(client.calls[0]!, 'hangup', 'NORMAL_TEMPORARY_FAILURE', { sipCode: 503, sipReason: 'No Routes Found' });
    expect(s.phone.current.phase).toBe('idle');
    expect(s.phone.current.message).toContain('Singapore blocks calls');
    await s.phone.dial('+81 3 1234 5678');
    expect(client.calls).toHaveLength(2);
  });

  it('ignores updates for other calls and unknown states', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.emit('telnyx.notification', { type: 'callUpdate', call: { id: 'someone-else', state: 'hangup' } });
    client.update(call, 'some-future-state');
    client.emit('telnyx.notification', { type: 'callUpdate' });
    expect(s.phone.current.phase).toBe('calling');
  });

  it('places one call at a time', async () => {
    const s = setup();
    const { client } = await dialled(s);
    await s.phone.dial('+44 20 7946 0018');
    expect(client.calls).toHaveLength(1);
  });

  it('hangs up straight away and ignores the late hang-up event', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.update(call, 'active');
    s.phone.hangup();
    expect(s.phone.current).toMatchObject({ phase: 'idle', message: 'Call ended.' });
    await Promise.resolve();
    expect(call.hangup).toHaveBeenCalledOnce();
    client.update(call, 'hangup', 'ORIGINATOR_CANCEL');
    expect(s.phone.current.message).toBe('Call ended.');
  });

  it('survives hangup() throwing inside the SDK', async () => {
    const s = setup();
    const { call } = await dialled(s);
    call.hangup.mockImplementation(() => {
      throw new Error('boom');
    });
    s.phone.hangup();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(s.phone.current.phase).toBe('idle');
  });

  it('cancelling while connecting stops the call from being placed', async () => {
    const s = setup({ autoReady: false });
    const dialing = s.phone.dial('+81312345678');
    await vi.waitFor(() => expect(s.clients).toHaveLength(1));
    s.phone.hangup();
    expect(s.phone.current).toMatchObject({ phase: 'idle', message: 'Call cancelled.' });

    clientAt(s, 0).emit('telnyx.ready');
    await dialing;
    expect(clientAt(s, 0).calls).toHaveLength(0);
    expect(s.phone.current.message).toBe('Call cancelled.');
  });

  it('reuses the logged-in session for the next call', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.update(call, 'hangup', 'NORMAL_CLEARING');
    await s.phone.dial('+44 20 7946 0018');
    expect(s.getToken).toHaveBeenCalledOnce();
    expect(client.calls).toHaveLength(2);
  });

  it('logs in again once the token is getting old', async () => {
    const s = setup();
    const first = await dialled(s);
    first.client.update(first.call, 'hangup');
    s.clock.now += TOKEN_MAX_AGE_MS;
    await s.phone.dial('+44 20 7946 0018');
    expect(s.getToken).toHaveBeenCalledTimes(2);
    expect(first.client.disconnect).toHaveBeenCalledOnce();
    expect(s.clients).toHaveLength(2);
  });

  it('shows the token error and never creates a client', async () => {
    const s = setup({ token: { ok: false, message: 'Not signed in. Reload the page to sign in again.' } });
    await s.phone.dial('+81312345678');
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true, message: 'Not signed in. Reload the page to sign in again.' });
    expect(s.clients).toHaveLength(0);
  });

  it('gives up when Telnyx never answers the login', async () => {
    vi.useFakeTimers();
    const s = setup({ autoReady: false });
    const dialing = s.phone.dial('+81312345678');
    await vi.advanceTimersByTimeAsync(1000);
    await dialing;
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true });
    expect(s.phone.current.message).toContain('did not respond');
    expect(clientAt(s, 0).disconnect).toHaveBeenCalled();
  });

  it('reports a refused login without showing the SDK error', async () => {
    const s = setup({ autoReady: false });
    const dialing = s.phone.dial('+81312345678');
    await vi.waitFor(() => expect(s.clients).toHaveLength(1));
    clientAt(s, 0).emit('telnyx.error', { error: { code: 46002, fatal: true, message: 'bad token' } });
    await dialing;
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true });
    expect(s.phone.current.message).toContain('refused the login');
    expect(JSON.stringify(s.views)).not.toContain('bad token');
    expect(clientAt(s, 0).disconnect).toHaveBeenCalled();
  });

  it('says Telnyx is unreachable for other fatal errors during login, and waits out non-fatal ones', async () => {
    const s = setup({ autoReady: false });
    const dialing = s.phone.dial('+81312345678');
    await vi.waitFor(() => expect(s.clients).toHaveLength(1));
    clientAt(s, 0).emit('telnyx.error', { error: { code: 48001, fatal: false } });
    expect(s.phone.current.phase).toBe('connecting');
    clientAt(s, 0).emit('telnyx.error', { error: { code: 45001, fatal: true } });
    await dialing;
    expect(s.phone.current.message).toContain('Could not reach Telnyx');
  });

  it('reports connect() rejecting', async () => {
    const s = setup({ connectFails: true });
    await s.phone.dial('+81312345678');
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true });
    expect(s.phone.current.message).toContain('Could not reach Telnyx');
  });

  it('shares one login when a dial is cancelled and redialled during the token fetch', async () => {
    let release!: (token: TokenResult) => void;
    const s = setup();
    s.getToken.mockImplementationOnce(() => new Promise<TokenResult>((resolve) => (release = resolve)));
    const first = s.phone.dial('+81312345678');
    s.phone.hangup();
    const second = s.phone.dial('+44 20 7946 0018');
    release({ ok: true, token: 't' });
    await Promise.all([first, second]);
    expect(s.getToken).toHaveBeenCalledOnce();
    expect(s.clients).toHaveLength(1);
    expect(clientAt(s, 0).newCallOptions).toEqual([{ destinationNumber: '+442079460018', audio: true, video: false }]);
  });

  it('keeps the call through a brief network drop', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.update(call, 'active');
    client.emit('telnyx.error', { error: { code: 48001, fatal: false } });
    client.emit('telnyx.error', { error: { code: 47001, fatal: false }, callId: call.id });
    client.emit('telnyx.error', { error: { code: 42004, fatal: true }, callId: call.id, recoverable: true });
    expect(s.phone.current).toMatchObject({ phase: 'active', message: 'Connected.' });
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('shows reconnecting while the socket is down, and carries on once it is back', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.update(call, 'active');
    client.emit('telnyx.socket.close');
    expect(s.phone.current).toMatchObject({ phase: 'active', message: 'Reconnecting…' });
    client.emit('telnyx.ready');
    expect(s.phone.current).toMatchObject({ phase: 'active', message: 'Connected.' });
    s.phone.hangup();
    await Promise.resolve();
    expect(call.hangup).toHaveBeenCalledOnce();
  });

  it.each([
    ['reconnection gives up', { error: { code: 45003, fatal: true } }],
    ['the call is not carried over', { error: { code: 48501 } }],
  ])('ends the call and logs out when %s', async (_label, event) => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.update(call, 'active');
    client.emit('telnyx.socket.close');
    client.emit('telnyx.error', event);
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true, message: 'The connection to Telnyx was lost.' });
    expect(client.disconnect).toHaveBeenCalled();
    await Promise.resolve();
    expect(call.hangup).toHaveBeenCalledOnce();

    await s.phone.dial('+81312345678');
    expect(s.clients).toHaveLength(2);
  });

  it('logs in again for the next call after the socket closed between calls', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.update(call, 'hangup');
    client.emit('telnyx.socket.close');
    await s.phone.dial('+81312345678');
    expect(s.clients).toHaveLength(2);
    expect(client.disconnect).toHaveBeenCalled();
  });

  it('ends only our call on a fatal error for it, keeping the session', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.emit('telnyx.error', { error: { code: 40004, fatal: true }, callId: 'an-older-call' });
    expect(s.phone.current.phase).toBe('calling');
    client.emit('telnyx.error', { error: { code: 40004, fatal: true }, callId: call.id });
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true, message: 'The call dropped because of a connection error.' });
    expect(client.disconnect).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(call.hangup).toHaveBeenCalledOnce();
  });

  it.each([42001, 42002, 42003])('explains a microphone problem (%i)', async (code) => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.emit('telnyx.error', { error: { code, fatal: true }, callId: call.id });
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true });
    expect(s.phone.current.message).toContain('Microphone');
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('explains a microphone notification for our call only', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    client.emit('telnyx.notification', { type: 'userMediaError', call: { id: 'other' } });
    expect(s.phone.current.phase).toBe('calling');
    client.emit('telnyx.notification', { type: 'userMediaError', call: { id: call.id } });
    expect(s.phone.current.message).toContain('Microphone');
  });

  it('mutes and sends keypad tones only during an answered call', async () => {
    const s = setup();
    const { client, call } = await dialled(s);
    s.phone.toggleMute();
    s.phone.sendDigit('1');
    expect(call.muteAudio).not.toHaveBeenCalled();
    expect(call.dtmf).not.toHaveBeenCalled();

    client.update(call, 'active');
    s.phone.toggleMute();
    expect(call.muteAudio).toHaveBeenCalledOnce();
    expect(s.phone.current.muted).toBe(true);
    s.phone.toggleMute();
    expect(call.unmuteAudio).toHaveBeenCalledOnce();
    expect(s.phone.current.muted).toBe(false);

    s.phone.sendDigit('#');
    s.phone.sendDigit('x');
    s.phone.sendDigit('12');
    expect(call.dtmf.mock.calls).toEqual([['#']]);
  });

  describe('call-length limit', () => {
    const WARNING_AT = MAX_CALL_MS - LIMIT_WARNING_MS;

    async function answered() {
      vi.useFakeTimers();
      const s = setup();
      const { client, call } = await dialled(s);
      client.update(call, 'active');
      return { s, client, call };
    }

    /** Moves the clock on, then lets one limit check run, as after a device wakes from sleep. */
    async function pass(s: Setup, ms: number) {
      s.clock.now += ms;
      await vi.advanceTimersByTimeAsync(1000);
    }

    it('warns shortly before the limit, then hangs up at it', async () => {
      const { s, call } = await answered();
      await pass(s, WARNING_AT - 1);
      expect(s.phone.current.message).toBe('Connected.');
      await pass(s, 1);
      expect(s.phone.current).toMatchObject({ phase: 'active', isError: false });
      expect(s.phone.current.message).toContain('will end soon');

      await pass(s, LIMIT_WARNING_MS - 1);
      expect(call.hangup).not.toHaveBeenCalled();
      await pass(s, 1);
      expect(s.phone.current).toMatchObject({ phase: 'idle', isError: false });
      expect(s.phone.current.message).toContain('60-minute limit');
      expect(call.hangup).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('shows the warning once, without redrawing the page every second', async () => {
      const { s } = await answered();
      await pass(s, WARNING_AT);
      const drawn = s.views.length;
      await pass(s, 1000);
      expect(s.views).toHaveLength(drawn);
    });

    it('still applies while reconnecting, and shows the warning after it', async () => {
      const { s, client, call } = await answered();
      client.emit('telnyx.socket.close');
      await pass(s, WARNING_AT);
      expect(s.phone.current.message).toBe('Reconnecting…');
      client.emit('telnyx.ready');
      expect(s.phone.current.message).toContain('will end soon');
      client.emit('telnyx.socket.close');
      await pass(s, LIMIT_WARNING_MS);
      expect(s.phone.current.phase).toBe('idle');
      expect(call.hangup).toHaveBeenCalledOnce();
    });

    it('is not restarted by hold and resume', async () => {
      const { s, client, call } = await answered();
      await pass(s, WARNING_AT);
      client.update(call, 'held');
      client.update(call, 'active');
      await pass(s, LIMIT_WARNING_MS);
      expect(s.phone.current.phase).toBe('idle');
    });

    it('starts afresh for each call and leaves no timer behind', async () => {
      const { s, client, call } = await answered();
      await pass(s, WARNING_AT);
      client.update(call, 'hangup');
      expect(vi.getTimerCount()).toBe(0);

      const next = await dialled(s);
      await pass(s, MAX_CALL_MS); // ringing time doesn't count
      expect(s.phone.current.phase).toBe('calling');
      next.client.update(next.call, 'active');
      await pass(s, WARNING_AT - 1);
      expect(s.phone.current.message).toBe('Connected.');
      s.phone.hangup();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it('offers the call audio for display only while there is a call', async () => {
    const s = setup();
    expect(s.phone.audio).toEqual({ local: undefined, remote: undefined });
    const { call } = await dialled(s);
    const local = {} as MediaStream;
    Object.assign(call, { localStream: local });
    expect(s.phone.audio.local).toBe(local);
    s.phone.hangup();
    expect(s.phone.audio.local).toBeUndefined();
  });

  it('reports a call that cannot be started', async () => {
    const s = setup({ autoReady: false });
    const dialing = s.phone.dial('+81312345678');
    await vi.waitFor(() => expect(s.clients).toHaveLength(1));
    clientAt(s, 0).newCall = () => {
      throw new Error('no mic');
    };
    clientAt(s, 0).emit('telnyx.ready');
    await dialing;
    expect(s.phone.current).toMatchObject({ phase: 'idle', isError: true, message: 'The call could not be started.' });
  });
});
