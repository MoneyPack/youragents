import { useCallback, useSyncExternalStore } from "react";

import { speaker, type SpeechSnapshot } from "./index";

const subscribeSpeech = (fn: () => void) => speaker.subscribe(fn);
const getSpeechSnapshot = () => speaker.state;

export function useSpeech(): SpeechSnapshot {
  return useSyncExternalStore(subscribeSpeech, getSpeechSnapshot, getSpeechSnapshot);
}

export function useIsSpeaking(messageId: string): boolean {
  const isThisMessage = useCallback(() => {
    const state = speaker.state;
    return state.messageId === messageId && state.status !== "idle";
  }, [messageId]);
  return useSyncExternalStore(subscribeSpeech, isThisMessage, isThisMessage);
}
