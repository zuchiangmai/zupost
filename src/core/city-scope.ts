export interface CityScope {
  readonly cityHost: string;
  readonly cityDid?: string;
  readonly viewerDid?: string;
}

export function cityScopeKey(scope?: CityScope | null): string | undefined {
  if (!scope?.cityHost || !scope.cityDid || !scope.viewerDid || scope.viewerDid === "did:zu:local") return undefined;
  if (!scope.cityDid.startsWith("did:") || !scope.viewerDid.startsWith("did:")) return undefined;
  return JSON.stringify([scope.cityHost, scope.cityDid, scope.viewerDid]);
}

export function sameCityScope(left?: CityScope | null, right?: CityScope | null): boolean {
  const key = cityScopeKey(left);
  return Boolean(key && key === cityScopeKey(right));
}

export function canAccessDelivery(
  job: { readonly cityHost: string; readonly cityDid?: string; readonly authorDid: string },
  session?: CityScope,
): boolean {
  if (!job.cityDid) {
    return job.authorDid === "did:zu:local" || Boolean(session?.viewerDid &&
      session.cityHost === job.cityHost && session.viewerDid === job.authorDid);
  }
  return sameCityScope({ cityHost: job.cityHost, cityDid: job.cityDid, viewerDid: job.authorDid }, session);
}
