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
 */
public class MppToMsdpi {
  public static void main(String[] a) throws Exception {
    if (a.length < 2) { System.err.println("Kullanim: MppToMsdpi girdi.mpp cikti.xml"); System.exit(2); }
    ProjectFile p = new UniversalProjectReader().read(a[0]);
    if (p == null) { System.err.println("Dosya okunamadi: " + a[0]); System.exit(1); }
    Set<Integer> orange = new TreeSet<>();
    for (View v : p.getViews()) {
      if (!(v instanceof GanttChartView)) continue;
      GanttBarStyleException[] ex = ((GanttChartView) v).getBarStyleExceptions();
      if (ex == null) continue;
      for (GanttBarStyleException x : ex) {
        java.awt.Color c = x.getMiddleColor();
        if (c == null) continue;
        int r = c.getRed(), g = c.getGreen(), b = c.getBlue();
        if (r > 200 && g > 90 && g < 170 && b < 100) orange.add(Integer.valueOf(x.getTaskUniqueID()));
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
