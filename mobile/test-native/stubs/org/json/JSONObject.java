package org.json; import java.util.*;
public class JSONObject { public final Map<String,Object> m = new LinkedHashMap<>();
 public JSONObject put(String k, Object v){ m.put(k,v); return this; } public JSONObject put(String k, long v){ m.put(k,v); return this; } public JSONObject put(String k, int v){ m.put(k,v); return this; } public JSONObject put(String k, boolean v){ m.put(k,v); return this; }
 public long optLong(String k, long d){ Object v=m.get(k); return v instanceof Number ? ((Number)v).longValue() : d; } public String toString(){ return m.toString(); } }
