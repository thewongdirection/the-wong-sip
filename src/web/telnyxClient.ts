/** Adapts the Telnyx WebRTC SDK to the small RtcClient interface Phone uses. */
import { TelnyxRTC } from '@telnyx/webrtc';
import type { RtcClient } from './phone';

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
    newCall: (options) => client.newCall(options),
  };
}
