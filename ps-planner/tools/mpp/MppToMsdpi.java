import org.mpxj.*;
import org.mpxj.mpp.*;
import org.mpxj.reader.UniversalProjectReader;
import org.mpxj.writer.FileFormat;
import org.mpxj.writer.UniversalProjectWriter;
import java.util.*;

/**
 * MS Project (.mpp) -> MSPDI (.xml) donusturucu.
 * Ek olarak Gantt gorunumunde TURUNCU cubuk stili verilmis gorevleri (butcesi onaylanmayanlar)
 * "Flag1" (takma ad: "Butce Onaysiz") alaninda isaretler; PS Planlayici bu alani otomatik tanir.
 * MS Project'te varsayilan "Gorev" cubugu turuncudur; ozel (mavi vb.) cubuk stili verilmemis normal gorevler de
 * turuncu sayilir (= butcesi onaylanmayan).
 */
public class MppToMsdpi {
  static boolean isOrange(java.awt.Color c) {
    int r = c.getRed(), g = c.getGreen(), b = c.getBlue();
    return r > 200 && g > 90 && g < 170 && b < 100;
  }

  public static void main(String[] a) throws Exception {
    if (a.length < 2) { System.err.println("Kullanim: MppToMsdpi girdi.mpp cikti.xml"); System.exit(2); }
    ProjectFile p = new UniversalProjectReader().read(a[0]);
    if (p == null) { System.err.println("Dosya okunamadi: " + a[0]); System.exit(1); }
    Set<Integer> orange = new TreeSet<>();
    Map<Integer, Boolean> exceptionOrange = new HashMap<>();
    boolean defaultOrange = false;
    Set<Integer> boldRows = new HashSet<>();
    for (View v : p.getViews()) {
      if (!(v instanceof GanttChartView)) continue;
      TableFontStyle[] fonts = ((GanttChartView) v).getTableFontStyles();
      if (fonts != null) for (TableFontStyle s : fonts) {
        if (s.getBold() && s.getFieldType() == TaskField.NAME) boldRows.add(Integer.valueOf(s.getRowUniqueID()));
      }
      GanttBarStyleException[] ex = ((GanttChartView) v).getBarStyleExceptions();
      if (ex == null) continue;
      for (GanttBarStyleException x : ex) {
        java.awt.Color c = x.getMiddleColor();
        if (c == null) continue;
        boolean o = isOrange(c);
        exceptionOrange.put(Integer.valueOf(x.getTaskUniqueID()), o);
        if (o) orange.add(Integer.valueOf(x.getTaskUniqueID()));
      }
      GanttBarStyle[] styles = ((GanttChartView) v).getBarStyles();
      if (styles != null) for (GanttBarStyle s : styles) {
        String show = String.valueOf(s.getShowForTasks());
        if (show.contains("Normal") && show.contains("Active") && !show.contains("Not Active") && !show.contains("Split")
            && !show.contains("Rolled Up") && !show.contains("Summary") && s.getMiddleColor() != null) {
          defaultOrange = isOrange(s.getMiddleColor());
          break;
        }
      }
    }
    if (defaultOrange) {
      for (Task t : p.getTasks()) {
        Integer id = t.getUniqueID();
        if (id == null || exceptionOrange.containsKey(id) || boldRows.contains(id)) continue;
        boolean leaf = !t.getSummary() && !t.getMilestone() && t.getActive() && t.getChildTasks().isEmpty();
        if (leaf && t.getName() != null) orange.add(id);
      }
    }
    p.getCustomFields().add(TaskField.FLAG1).setAlias("Bütçe Onaysız");
    int n = 0;
    for (Task t : p.getTasks()) {
      if (t.getUniqueID() != null && orange.contains(t.getUniqueID())) { t.set(TaskField.FLAG1, Boolean.TRUE); n++; }
    }
    new UniversalProjectWriter(FileFormat.MSPDI).write(p, a[1]);
    System.out.println("Gorev: " + p.getTasks().size() + ", turuncu (butcesi onaysiz) isaretlenen: " + n + " " + orange);
  }
}
