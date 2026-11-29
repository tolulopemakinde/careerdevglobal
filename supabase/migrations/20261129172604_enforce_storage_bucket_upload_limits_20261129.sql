-- Enforce server-side upload limits that match the current client-side upload controls.
-- Existing stored objects are not modified or deleted.

UPDATE storage.buckets
SET file_size_limit = 10485760,
    allowed_mime_types = ARRAY[
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain',
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif'
    ]
WHERE id = 'client-documents';

UPDATE storage.buckets
SET file_size_limit = 5242880
WHERE id = 'career-insights';
