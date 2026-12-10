package app.almanac;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

// Hands a file the page made to another app (client/src/lib/figures.js, exportFigure): the
// WebView doesn't save downloads, so a figure exported in the app is offered to the apps that
// take files instead, such as Files, Drive or mail.
@CapacitorPlugin(name = "AlmanacFiles")
public class FilesPlugin extends Plugin {

    // share({ name, type, text }): writes `text` to a file called `name` and opens the share sheet.
    @PluginMethod
    public void share(PluginCall call) {
        String name = call.getString("name");
        String type = call.getString("type", "application/octet-stream");
        String text = call.getString("text");
        if (name == null || text == null) {
            call.reject("No file to share");
            return;
        }
        // The page names it, but only ever a file in this folder.
        name = new File(name).getName();
        if (name.isEmpty() || name.equals(".") || name.equals("..")) name = "figure.html";
        File dir = new File(getContext().getCacheDir(), "exports");
        if (!dir.isDirectory() && !dir.mkdirs()) {
            call.reject("Couldn't make a folder for it");
            return;
        }
        File file = new File(dir, name);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            call.reject("Couldn't write it", e);
            return;
        }
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(type);
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.putExtra(Intent.EXTRA_TITLE, name);
        send.setClipData(ClipData.newRawUri(name, uri));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(send, name);
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(chooser);
        call.resolve();
    }
}
