// Minimal stand-ins so the app's AgentNetwork.tsx runs unchanged outside React Native.
export const effects = [];
export const useRef = (v) => ({ current: v });
export const useEffect = (fn) => { effects.push(fn); };
export const h = (type, props) => ({ type, props });
export const View = "div";
