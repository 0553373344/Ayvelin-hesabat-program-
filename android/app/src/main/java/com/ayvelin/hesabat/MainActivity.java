package com.ayvelin.hesabat;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WhatsAppAutoSenderPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
