// Typed JSON body helpers.
//
// The generated .cloudflare/types (included in tsconfig for editor support)
// types Response.json()/Request.json() as Promise<unknown>. Casting once here
// keeps every call site typed the same way whether the build has run or not.

export async function readJson<T>(source: Request | Response, fallback: T): Promise<T> {
  try {
    const value: unknown = await source.json();
    return (value == null ? fallback : value) as T;
  } catch {
    return fallback;
  }
}
