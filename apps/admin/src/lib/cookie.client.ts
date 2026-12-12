"use client";

export function deleteClientCookie(key: string) {
  // biome-ignore lint/suspicious/noDocumentCookie: remove the legacy cookie set by the shared sidebar.
  document.cookie = `${key}=; path=/; max-age=0; SameSite=Lax`;
}
