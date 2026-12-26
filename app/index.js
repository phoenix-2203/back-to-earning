// The public functions of B2E. Everything here is documented in ../INTEGRATE.md;
// anything imported from another file may change without notice.
export {
  NETWORKS, check, watch, flagsFor,          // read: an address, or every watched pool
  buildMove, buildDeposit, sendSigned,       // unsigned transactions, and sending a signed one
  explainError, GUARD_ERRORS,                // the contract's refusals in plain words
  supplyRate, afterDeposit, STOPPED,         // the rate maths, the same steps as the contract
  pct, units,                                // 7-decimal numbers to percent and tokens
} from "./b2e.js";
