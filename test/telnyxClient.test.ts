import { createTelnyxClient } from '../src/web/telnyxClient';

const sdk = vi.hoisted(() => ({ calls: {} as Record<string, unknown>, newCall: undefined as unknown }));

vi.mock('@telnyx/webrtc', () => ({
  TelnyxRTC: class {
    calls = sdk.calls;
    newCall = () => sdk.newCall;
  },
}));

function fakeSdkCall(id: string) {
  return {
    id,
    localStream: { owner: 'local' },
    remoteStream: { owner: 'remote' },
    hangup: vi.fn(),
    dtmf: vi.fn(),
    muteAudio: vi.fn(),
    unmuteAudio: vi.fn(),
  };
}

describe('createTelnyxClient', () => {
  function placeCall() {
    const original = fakeSdkCall('call-1');
    sdk.newCall = original;
    sdk.calls['call-1'] = original;
    const call = createTelnyxClient('fake.login.token', 'remote-audio').newCall({
      destinationNumber: '+81312345678',
      audio: true,
      video: false,
    });
    return { original, call };
  }

  it('acts on the replacement call after the SDK recovers from a dropped connection', () => {
    const { original, call } = placeCall();
    const recovered = fakeSdkCall('call-1');
    sdk.calls['call-1'] = recovered;

    call.muteAudio();
    call.unmuteAudio();
    call.dtmf('5');
    call.hangup();
    expect(recovered.muteAudio).toHaveBeenCalledOnce();
    expect(recovered.unmuteAudio).toHaveBeenCalledOnce();
    expect(recovered.dtmf).toHaveBeenCalledWith('5');
    expect(recovered.hangup).toHaveBeenCalledOnce();
    expect(original.muteAudio).not.toHaveBeenCalled();
    expect(call.localStream).toBe(recovered.localStream);
    expect(call.remoteStream).toBe(recovered.remoteStream);
  });

  it('falls back to the original call once the SDK has forgotten it', () => {
    const { original, call } = placeCall();
    delete sdk.calls['call-1'];
    call.hangup();
    expect(original.hangup).toHaveBeenCalledOnce();
  });
});
