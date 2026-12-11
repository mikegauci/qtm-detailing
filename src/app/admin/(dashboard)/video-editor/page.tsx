import { VideoEditor } from "@/components/admin/video-editor";
import { requireAdmin } from "@/lib/supabase/admin";
import { isDriveConnected } from "@/lib/google-drive";

export const metadata = { title: "Video Editor" };

export default async function VideoEditorPage() {
  const { user } = await requireAdmin();
  return <VideoEditor userId={user.id} driveConnected={await isDriveConnected()} animationEnabled={Boolean(process.env.FAL_KEY)} />;
}
