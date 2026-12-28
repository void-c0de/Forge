package com.getcapacitor;
import java.util.concurrent.*;
public class PluginCall { public final JSObject data = new JSObject(); public final CompletableFuture<Object> done = new CompletableFuture<>(); public String code;
 public String getString(String k, String d){ Object v=data.m.get(k); return v==null? d : String.valueOf(v); }
 public Boolean getBoolean(String k, Boolean d){ Object v=data.m.get(k); return v instanceof Boolean ? (Boolean) v : d; }
 public JSObject getData(){ return data; }
 public void resolve(JSObject r){ done.complete(r); } public void resolve(){ done.complete("ok"); }
 public void reject(String msg, String code){ this.code=code; done.complete("REJECT:"+code+":"+msg); } }
