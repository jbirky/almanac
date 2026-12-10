package app.almanac;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugin, for the Today widget.
        registerPlugin(WidgetPlugin.class);
        // And for exporting a figure as a file, to another app.
        registerPlugin(FilesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
