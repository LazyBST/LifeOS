import { notFound } from 'next/navigation';
import { areaBySlug, areaColor } from '@/lib/domain/areas';
import { areaPagesOn } from '@/lib/domain/page-docs';
import { ClassicArea } from '@/components/area/ClassicArea';
import { SetPageContext } from '@/components/chat/page-context';
import { PageView } from '@/components/page/PageView';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [area, on] = await Promise.all([areaBySlug(slug), areaPagesOn()]);
  if (!area) notFound();
  if (!on) return <ClassicArea area={area} slug={slug} />;
  return (
    <>
      <SetPageContext ctx={{ route: `/area/${slug}`, entity_type: 'area', entity_id: area.id, area_id: area.id }} />
      <PageView key={area.id} type="area" id={area.id} title={area.name} color={areaColor(area)} />
    </>
  );
}
