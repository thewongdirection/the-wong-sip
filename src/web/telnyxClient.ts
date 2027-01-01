/** Adapts the Telnyx WebRTC SDK to the small RtcClient interface Phone uses. */
import { TelnyxRTC } from '@telnyx/webrtc';
import type { RtcCall, RtcClient } from './phone';

export function createTelnyxClient(loginToken: string, remoteAudioId: string): RtcClient {
  const client = new TelnyxRTC({
    login_token: loginToken,
    // Don't send per-call quality reports to Telnyx. (Hanging up when the tab
    // closes is the SDK's default.)
    enableCallReports: false,
  });
  // Where the other side's audio plays.
  client.remoteElement = remoteAudioId;

  return {
    on: (event, handler) => client.on(event, handler),
    connect: () => client.connect(),
    disconnect: () => client.disconnect(),
    newCall: (options) => followCall(client, client.newCall(options)),
  };
}

/**
 * After a dropped connection the SDK carries a call over by replacing its call
 * object with a new one under the same id. This always acts on the current one;
 * otherwise Mute would silence the dead call while the other side still hears you.
 */
function followCall(client: TelnyxRTC, original: ReturnType<TelnyxRTC['newCall']>): RtcCall {
  const { id } = original;
  const current = () => client.calls[id] ?? original;
  return {
    id,
    get localStream() {
      return current().localStream;
    },
    get remoteStream() {
      return current().remoteStream;
    },
    hangup: () => current().hangup(),
    dtmf: (digit) => current().dtmf(digit),
    muteAudio: () => current().muteAudio(),
    unmuteAudio: () => current().unmuteAudio(),
    setOutgoingTrack: (track) => {
      const sender = audioSender(current());
      const wanted = track === undefined ? current().localStream?.getAudioTracks()[0] : track;
      if (!sender || wanted === undefined || sender.track === wanted) return;
      // Fails only if the call is ending; the next repeat tries again.
      void sender.replaceTrack(wanted).catch(() => undefined);
    },
  };
}

/** The SDK's connection isn't in its public types, and doesn't exist until the microphone is open. */
function audioSender(call: object): RTCRtpSender | undefined {
  const connection = (call as { peer?: { instance?: RTCPeerConnection } }).peer?.instance;
  return connection?.getTransceivers().find(({ receiver }) => receiver.track.kind === 'audio')?.sender;
}
