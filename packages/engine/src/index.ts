import type { BuyBox, DealAnswer, NetworkBuyer, Sale, Subject } from "./types";
import { classifySales, valueFromSales, type ValueOptions } from "./valuation";
import { estimateRehab, maxOffer, rehabMath } from "./offer";
import { matchNetwork, milesFrom, rankBuyers } from "./buyers";
import { investorPrice } from "./investorPrice";

export * from "./types";
export { valueFromSales, pricePerSqft, classifySales, isBusiness, rehabTier, factsDistance, VALUE_DEFAULTS, type ValueOptions } from "./valuation";
export { fitPriceIndex, indexFactor, repeatSalesPairs, type PriceIndex } from "./priceIndex";
export { estimateRehab, maxOffer, rehabMath } from "./offer";
export { rankBuyers, normalizeBuyer, matchNetwork, milesBetween, milesFrom } from "./buyers";

/** The whole napkin: one address in, three answers out. */
export function answer(
  subject: Subject,
  sales: Sale[],
  box: BuyBox,
  today = new Date(),
  networkBuyers: NetworkBuyer[] = [],
  valueOpts: Partial<ValueOptions> = {},
): DealAnswer {
  const withMiles = sales.map((s) => ({ ...s, miles: milesFrom(subject, s) }));
  const classified = classifySales(withMiles);
  const valuation = valueFromSales(subject, classified, valueOpts);
  const perSqft = box.rehabPerSqft ?? 40;
  const rehab = estimateRehab(subject, perSqft);
  const offer = { ...maxOffer(valuation.lowArv, rehab, box), rehabMath: rehabMath(subject, perSqft, box.rehabLevel) };
  const buyers = rankBuyers(subject, classified, offer.maxOffer || offer.buyerMaxPrice, today, 5);
  const network = matchNetwork(networkBuyers, subject, offer.maxOffer + offer.fee);
  return { subject, valuation, offer, buyers, network, investor: investorPrice(subject, sales) };
}
export { buyerBlast, fitsBuyBox, boxFromProfile, DEFAULT_REPAIR_LEVEL, offerFromShared, sharedFromAnswer, closingChecklist, dealUpside, sameCalendarMonth, analystVerdict, offerRange, scoreBuyBox, staleRepairs, missReason, type BoxLead, type Verdict, type ChecklistItem, type LeadNumbers, type BuyBoxProfile, type SharedValue } from "./agents";
export { constantTimeEqual, DNC_WARNING } from "./sms";
export { quotaAllows, signedInUserId } from "./access";
export { pickFocus, isUserAction, needsBuyer, FOCUS_STAGES, type FocusCandidate } from "./focus";
export { ENTITLEMENTS, effectivePlan, planDecision, planFromLookupKey, plansMode, plansOnPage, isFounderLookup, PLAN_LOOKUP_KEYS, type Plan, type Entitlements, type PlansMode, type PlanAction } from "./plans";
export { csvCell, toCsv, csvFileName, type CsvColumn } from "./csv";
export * from "./team";
export * from "./bulk";
export * from "./intros";
export * from "./gmail";
export {
  countyMarketValue, toLandParcel, groupDeals, rankDevelopers, holdingsOf, landSignals, landOffer, relationshipMap, buildLandLeads, sitesOf, isAnchorOwner, isOffLimitsUse,
  LAND_MIN_VALUE_DEFAULT, LAND_SIGNAL_LABEL, LAND_SIGNAL_POINTS, LARA_SEARCH,
  type LandParcel, type LandDeal, type Developer, type LandSignal, type LandOffer, type Relationship, type LandLead, type LandSite,
} from "./land";
export { skipTrace, freeTrace, callable, normalizePhone, textableFromTrace, type TracedContact, type SkipTraceInput, type SkipTraceProvider } from "./skiptrace";
export { fetchCookLand, cookParcel, cookDeals, cookBuyerSales, cookLevel, cookClassDescription, COOK } from "./sources/cook";
export { oaklandParcel, ottawaParcel, oaklandPageUrl, ottawaPageUrl, michiganParcels, michiganResidential, mailingState, readAllMichigan, MICHIGAN_SOURCES, MICHIGAN_PAGE } from "./sources/michigan";
export type { MichiganParcel } from "./sources/michigan";
export { dekalbParcel, dekalbParcels, dekalbPageUrl, dekalbResidential, augustaSalesUrl, augustaToSales, nextOffset, fetchDekalbPage, fetchAugustaSalesPage, GEORGIA_SOURCES, GEORGIA_PAGE } from "./sources/georgia";
export { mydecToSales, mydecHomeSales, mydecOtherHomeSales, mydecOthersPageUrl, mydecConditions, mydecPageUrl, readAllMyDec, nextSodaOffset, lakeParcel, winnebagoParcel, illinoisParcels, readAllIllinoisParcels, lakePageUrl, winnebagoPageUrl, ILLINOIS_SOURCES, ILLINOIS_PAGE, MYDEC_HOME_USES } from "./sources/illinois";
export type { MyDecSale, IllinoisParcel } from "./sources/illinois";
export { franklinParcel, franklinParcels, franklinParcelPageUrl, starkToSales, starkFeaturesToSales, starkSalesPageUrl, starkPending, starkDistress, ohioResidential, cityStateZipState, readAllOhio, OHIO_SOURCES, OHIO_PAGE } from "./sources/ohio";
export type { FranklinParcel } from "./sources/ohio";
export { phillyParcel, phillyParcels, phillyOpaSql, phillyOpaPageUrl, nextCartoOffset, montgomeryParcel, montgomeryParcels, montgomeryPageUrl, alleghenyParcel, alleghenyParcels, readAllPasda, paCityStateZipState, ALLEGHENY_NO_NAME, PA_SOURCES, PA_PAGE } from "./sources/pennsylvania";
export type { PaParcel } from "./sources/pennsylvania";
export { floridaParcel, floridaDeals, flUse, FL_COUNTIES, type FlParcelRow, type FlSaleRow } from "./sources/florida";
export { buildBuyerProfiles, inferBuyBox, buyBoxCard, buyerFit, buyerKind, isActiveBuyer, tierFor, traceLinks, quarters, BUYER_MARKETS, buyerMarketFor, type BuyerMarketKey, type BuyerProfile, type BuyerPurchase, type InferredBuyBox, type BuyerKind, type BuyerTier, type BuyerStrategy, type FitTarget } from "./buyerEngine";
export { zipTrend, trendLine, buyersNear, toBuyerLite, rentalValue, rentalsCap, zipPublicStats, calculatorMaxOffer, calculatorRehab, RENTALS_FREE, REHAB_RATES, TREND_MIN_SALES, PUBLIC_MIN_SALES, type ZipTrend, type BuyerLite, type BuyersNear, type RentalValue, type CompLine, type ZipPublicStats } from "./market";
export * from "./sellerOutreach";
export { cityForZip } from "./place";
export * from "./ownerResearch";
export * from "./closerPicks";
export * from "./rehabCondition";
export * from "./unseen";
export { focusHints, REST_DAYS, type TryEvent } from "./focus";
export { passedStep } from "./tasks";
export * from "./repriceSaved";
export * from "./wholesaleRules";
export * from "./simplify";
export { readAddress, matchScore, rankHouses, pickHouse, houseLine, streetOf, countyLine, addressKeys, canSuggest, placeName, type House, type TypedAddress } from "./addressSearch";
export { recordFromParcel, recordFromDeal, whyNoValue, type CountyRecord } from "./countyRecord";
export { dealEdge, pickByEdge, DEAL_EDGE, type EdgeCandidate, type Edge } from "./dealEdge";
