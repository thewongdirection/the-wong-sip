/** Wires the dial pad page to the Phone controller. */
import { formatDuration } from './callStatus';
import { CallTranslator } from './callTranslator';
import { requestToken, requestTranslationToken } from './connection';
import { element } from './dom';
import { openTranslationSession } from './geminiSession';
import { Phone, type PhoneView } from './phone';
import { createTelnyxClient } from './telnyxClient';
import { TranslationAudio } from './translationAudio';
import { TranslationPanel } from './translationPanel';
import { CallWaveforms } from './waveforms';

const REMOTE_AUDIO_ID = 'remote-audio';

const form = element<HTMLFormElement>('#dialer');
const numberInput = element<HTMLInputElement>('#number');
const keypad = element<HTMLDivElement>('#keypad');
const dialActions = element<HTMLDivElement>('.actions');
const inCallActions = element<HTMLDivElement>('.in-call');
const callButton = element<HTMLButtonElement>('#call');
const muteButton = element<HTMLButtonElement>('#mute');
const hangupButton = element<HTMLButtonElement>('#hangup');
const status = element<HTMLParagraphElement>('#status');
const timer = element<HTMLParagraphElement>('#timer');

let timerHandle: number | undefined;
let wasIdle = true;

function render(view: PhoneView): void {
  const idle = view.phase === 'idle';
  status.textContent = view.message;
  status.className = view.isError ? 'error' : view.phase === 'active' ? 'ok' : '';
  numberInput.readOnly = !idle;
  dialActions.hidden = !idle;
  inCallActions.hidden = idle;
  muteButton.disabled = view.phase !== 'active';
  // The label stays "Mute"; aria-pressed and the pressed style show its state.
  muteButton.setAttribute('aria-pressed', String(view.muted));
  hangupButton.textContent = view.phase === 'connecting' ? 'Cancel' : 'Hang up';
  renderTimer(view);
  if (view.phase === 'active') waveforms.start();
  else waveforms.stop();
  translator.setPhase(view.phase);
  moveFocus(idle);
}

/**
 * Keeps keyboard and screen-reader focus on a visible control when the
 * buttons swap. Focuses the Call button rather than the number box, so a
 * phone doesn't pop its keyboard up after every call.
 */
function moveFocus(idle: boolean): void {
  if (idle === wasIdle) return;
  wasIdle = idle;
  (idle ? callButton : hangupButton).focus({ preventScroll: true });
}

function renderTimer(view: PhoneView): void {
  window.clearInterval(timerHandle);
  timerHandle = undefined;
  const answeredAt = view.answeredAt;
  if (view.phase !== 'active' || answeredAt === undefined) {
    timer.textContent = '';
    return;
  }
  const tick = () => {
    timer.textContent = formatDuration(Math.floor((Date.now() - answeredAt) / 1000));
  };
  tick();
  timerHandle = window.setInterval(tick, 1000);
}

const phone = new Phone({
  getToken: () => requestToken(),
  createClient: (token) => createTelnyxClient(token, REMOTE_AUDIO_ID),
  onChange: render,
});

const waveforms = new CallWaveforms(
  {
    panel: element('#waveforms'),
    local: element<HTMLCanvasElement>('#local-waveform'),
    remote: element<HTMLCanvasElement>('#remote-waveform'),
  },
  () => phone.audio,
);

const remoteAudio = element<HTMLAudioElement>(`#${REMOTE_AUDIO_ID}`);
const translationPanel = new TranslationPanel((settings) => translator.configure(settings));
const translator = new CallTranslator(
  {
    createAudio: (onBlock) => new TranslationAudio(onBlock),
    getCallAudio: () => phone.audio,
    setOutgoingTrack: (track) => phone.setOutgoingTrack(track),
    muteOriginal: (muted) => {
      remoteAudio.muted = muted;
    },
    getToken: (languages) => requestTranslationToken(languages),
    openSession: openTranslationSession,
    onText: (speaker, kind, text) => translationPanel.addText(speaker, kind, text),
    onState: (speaker, state, message) => translationPanel.showState(speaker, state, message),
  },
  translationPanel.settings,
);

function addToNumber(text: string): void {
  numberInput.value += text;
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  waveforms.prepare();
  if (!phone.busy) translationPanel.clearCaptions();
  translator.prepare();
  void phone.dial(numberInput.value);
});

keypad.addEventListener('click', (event) => {
  const key = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-key]')?.dataset.key;
  if (!key) return;
  if (phone.busy) phone.sendDigit(key);
  else addToNumber(key);
});

element<HTMLButtonElement>('#plus').addEventListener('click', () => {
  if (!numberInput.value.startsWith('+')) numberInput.value = `+${numberInput.value}`;
});

element<HTMLButtonElement>('#backspace').addEventListener('click', () => {
  numberInput.value = numberInput.value.slice(0, -1);
});

muteButton.addEventListener('click', () => phone.toggleMute());
hangupButton.addEventListener('click', () => phone.hangup());

render(phone.current);
