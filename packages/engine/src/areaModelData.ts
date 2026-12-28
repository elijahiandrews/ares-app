// Written by packages/rellm/bench/area-model.ts. Don't edit by hand: run it again.
import type { AreaModel } from "./areaEstimate";

export interface FittedArea extends AreaModel {
  /** County values the sales covered (2nd to 98th percentile): outside them there is no estimate. */
  minValue: number;
  maxValue: number;
  /** How it did on sales it hadn't seen. */
  grade: { tests: number; medianError: number; lowOver15: number; inRange: number; from: string; to: string };
}

export const AREA_MODELS: Record<string, FittedArea> = {
  "ga-dekalb": {"asOf":"2026-12-11","sales":7156,"minValue":70456,"maxValue":1380518,"grade":{"tests":3831,"medianError":0.117,"lowOver15":0.1232,"inRange":0.5239,"from":"2026-05-21","to":"2026-11-17"},"curve":[{"x":12.0173,"y":12.0012},{"x":12.2622,"y":12.244},{"x":12.3838,"y":12.3773},{"x":12.501,"y":12.5071},{"x":12.6406,"y":12.6387},{"x":12.8158,"y":12.8353},{"x":13.0311,"y":13.0655},{"x":13.22,"y":13.2778},{"x":13.4225,"y":13.4784},{"x":13.8319,"y":13.8927}],"areas":{"30002":{"shift":0.0182,"sales":54},"30012":{"shift":-0.0861,"sales":1},"30021":{"shift":0.0246,"sales":61},"30030":{"shift":0.004,"sales":357},"30032":{"shift":0.0075,"sales":517},"30033":{"shift":-0.0027,"sales":415},"30034":{"shift":-0.005,"sales":399},"30035":{"shift":-0.0303,"sales":211},"30038":{"shift":-0.0384,"sales":376},"30039":{"shift":-0.028,"sales":13},"30058":{"shift":-0.0097,"sales":598},"30072":{"shift":-0.0126,"sales":13},"30079":{"shift":-0.0053,"sales":63},"30083":{"shift":0.0121,"sales":426},"30084":{"shift":0.0219,"sales":294},"30087":{"shift":0.016,"sales":228},"30088":{"shift":-0.0084,"sales":324},"30094":{"shift":0.0086,"sales":2},"30288":{"shift":0.0307,"sales":30},"30294":{"shift":0.003,"sales":140},"30306":{"shift":0.0682,"sales":113},"30307":{"shift":0.0166,"sales":216},"30316":{"shift":-0.0042,"sales":301},"30317":{"shift":0.0127,"sales":234},"30319":{"shift":0.0023,"sales":482},"30324":{"shift":-0.0142,"sales":95},"30329":{"shift":-0.0077,"sales":139},"30338":{"shift":0.0322,"sales":286},"30339":{"shift":-0.0018,"sales":1},"30340":{"shift":-0.0068,"sales":116},"30341":{"shift":-0.0051,"sales":274},"30345":{"shift":-0.0089,"sales":226},"30346":{"shift":-0.0274,"sales":17},"30350":{"shift":0.0078,"sales":8},"30360":{"shift":-0.0382,"sales":126}},"spread":[{"upTo":255200,"low":0.7356,"high":1.1819},{"upTo":466100,"low":0.8546,"high":1.1128},{"upTo":9007199254740991,"low":0.8601,"high":1.1427}]},
};
