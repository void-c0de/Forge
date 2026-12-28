package com.getcapacitor;
public class Plugin { public final java.util.List<JSObject> events = new java.util.concurrent.CopyOnWriteArrayList<>();
 public android.content.Context getContext(){ return new android.content.Context(); }
 public android.app.Activity getActivity(){ return new android.app.Activity(); }
 public final java.util.List<String> namen = new java.util.concurrent.CopyOnWriteArrayList<>();
 public void load(){} protected void handleOnDestroy(){}
 protected void notifyListeners(String ev, JSObject d){ events.add(d); namen.add(ev); } }
