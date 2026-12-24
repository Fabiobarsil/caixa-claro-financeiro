// CaixaCertus — foto de perfil (avatar).
// Destino na branch: src/lib/perfil/avatar.ts
// Pré-requisito: SCHEMA-AVATAR.sql aplicado (bucket `avatars`,
// escrita só na pasta do próprio usuário).
//
// A URL pública fica nos metadados do Supabase Auth
// (user_metadata.avatar_url) — banco novo não tem `profiles`.
// Sem foto, a tela mostra as iniciais do nome.

import { supabase } from '@/integrations/supabase/client';

export const AVATAR_BUCKET = 'avatars';
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export function iniciaisDoNome(name: string | null | undefined, email?: string | null): string {
  const base = (name ?? '').trim();
  if (base) {
    const parts = base.split(/\s+/).filter(Boolean);
    const first = parts[0]?.charAt(0) ?? '';
    const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
    return (first + last).toUpperCase() || 'U';
  }
  return (email?.trim().charAt(0) || 'U').toUpperCase();
}

function extOf(file: File): string {
  const fromName = file.name.split('.').pop()?.toLowerCase();
  if (fromName && ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(fromName)) return fromName;
  return file.type.split('/')[1] ?? 'jpg';
}

/** Sobe a foto, grava a URL nos metadados e devolve a URL (com cache-bust). */
export async function enviarAvatar(userId: string, file: File): Promise<string> {
  if (!ALLOWED_TYPES.includes(file.type)) {
    throw new Error('Escolha uma imagem JPG, PNG, WebP ou GIF.');
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw new Error('A foto passa de 2 MB. Escolha uma imagem menor.');
  }
  const path = `${userId}/avatar.${extOf(file)}`;
  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(path, file, { upsert: true, contentType: file.type, cacheControl: '3600' });
  if (uploadError) throw uploadError;

  const { data } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);
  const url = `${data.publicUrl}?v=${Date.now()}`;
  const { error: metaError } = await supabase.auth.updateUser({ data: { avatar_url: url } });
  if (metaError) throw metaError;
  return url;
}

/** Remove a foto do bucket (todas as extensões) e limpa os metadados. */
export async function removerAvatar(userId: string): Promise<void> {
  const { data: files } = await supabase.storage.from(AVATAR_BUCKET).list(userId);
  if (files?.length) {
    await supabase.storage
      .from(AVATAR_BUCKET)
      .remove(files.map((f) => `${userId}/${f.name}`));
  }
  const { error } = await supabase.auth.updateUser({ data: { avatar_url: null } });
  if (error) throw error;
}
