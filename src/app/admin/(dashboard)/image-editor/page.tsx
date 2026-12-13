import { ImageEditor } from "@/components/admin/image-editor";
import { requireAdmin } from "@/lib/supabase/admin";
import { isDriveConnected } from "@/lib/google-drive";
import { destinations } from "@/lib/photos/meta";

export const metadata = { title: "Image Editor" };

export default async function ImageEditorPage() {
  await requireAdmin();
  return (
    <ImageEditor
      connected={await isDriveConnected()}
      ai={!!process.env.OPENAI_API_KEY}
      accounts={destinations()}
    />
  );
}
