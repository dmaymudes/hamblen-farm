// A failure with a short code that is safe to show a signed-in visitor. The detail goes only to the log.
export class Problem extends Error {
  constructor(code, detail = "") {
    super(code + (detail && ": " + detail));
    this.code = code;
  }
}
