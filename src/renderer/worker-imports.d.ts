declare module "*?worker" {
  export default class BundledWorker extends Worker {
    constructor();
  }
}
