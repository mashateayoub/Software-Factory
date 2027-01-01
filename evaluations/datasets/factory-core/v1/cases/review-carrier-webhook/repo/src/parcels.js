/** Parcels in memory; `updatedAt` is the time of the last event that was applied, in milliseconds. */
export class Parcels {
  #byNumber = new Map();

  add(number) {
    this.#byNumber.set(number, { number, status: 'announced', updatedAt: null });
  }

  get(number) {
    const parcel = this.#byNumber.get(number);
    return parcel ? { ...parcel } : null;
  }

  /** Applies an event unless a newer one was applied before. */
  apply({ number, status, at }) {
    const parcel = this.#byNumber.get(number);
    if (!parcel || (parcel.updatedAt !== null && at <= parcel.updatedAt)) return;
    parcel.status = status;
    parcel.updatedAt = at;
  }
}
