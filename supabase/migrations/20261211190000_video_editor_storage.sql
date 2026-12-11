insert into storage.buckets (id, name, public, file_size_limit)
values ('video-editor', 'video-editor', false, 50000000)
on conflict (id) do nothing;

create policy "Admins can read their video editor files"
on storage.objects for select to authenticated
using (
  bucket_id = 'video-editor'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.has_role(auth.uid(), 'admin'::public.app_role))
);

create policy "Admins can add their video editor files"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'video-editor'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.has_role(auth.uid(), 'admin'::public.app_role))
);

create policy "Admins can delete their video editor files"
on storage.objects for delete to authenticated
using (
  bucket_id = 'video-editor'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.has_role(auth.uid(), 'admin'::public.app_role))
);
