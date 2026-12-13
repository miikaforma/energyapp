import HouseholdPage from '@energyapp/app/_components/Households/HouseholdPage';

export default async function Page({ params }: { params: Promise<{ householdId: string }> }) {
    const { householdId } = await params;
    return <HouseholdPage householdId={Number(householdId)} />;
}
