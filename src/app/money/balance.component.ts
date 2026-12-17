import {
  Component,
  OnInit,
  ChangeDetectionStrategy,
} from "@angular/core";
import { Title } from "@angular/platform-browser";
import { Chart } from "chart.js";
import ChartDataLabels from "chartjs-plugin-datalabels";

// types
import { Balance } from "../../crosscommon/entities/Balance";
import { Budget } from "../../crosscommon/entities/Budget";
import { Movement } from "../../crosscommon/entities/Movement";
import { Category } from "../../crosscommon/entities/Category";

// services
import { BalanceService } from "./balance.service";
import { BudgetService } from "./budget.service";
import { CategoryService } from "./category.service";
import { MovementService } from "./movement.service";
import { SyncAPI } from "../common/sync.api";
import { DateUtils } from "../../crosscommon/DateUtility";
import { AuthenticationService } from "../common/authentication.service";
import { totalExpenseByDate } from "./movement.indicators";
import { NotificationService } from "../common/notification.service";

const valueLabelPlugin = {
  id: "valueLabelPlugin",
  afterDatasetsDraw(chart: any, _: any, options: any) {
    const allowedCharts = [
      "capitalComparisonChart",
      "monthlyExpenseVsIncomeChart",
      "selectedAccountBalanceHistoryChart",
    ];
    if (!options?.enabled || !allowedCharts.includes(chart.canvas.id)) {
      return;
    }

    const { ctx } = chart;
    ctx.save();
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";

    chart.data.datasets.forEach((dataset: any, datasetIndex: number) => {
      const meta = chart.getDatasetMeta(datasetIndex);
      if (!meta || !meta.data) {
        return;
      }

      meta.data.forEach((bar: any, index: number) => {
        const rawValue = Number(dataset.data[index]);
        if (!Number.isFinite(rawValue) || rawValue === 0) {
          return;
        }

        const x = bar.x;
        const y = bar.y;
        const label = new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: "USD",
          maximumFractionDigits: 0,
        }).format(rawValue);

        ctx.fillStyle = "#222";
        ctx.fillText(label, x, y - 8);
      });
    });

    ctx.restore();
  },
};

Chart.register(valueLabelPlugin, ChartDataLabels);

interface BudgetSummaryRow {
  categoryId: string;
  categoryName: string;
  movementType: 1 | 2;
  budget: number;
  actual: number;
  difference: number;
}

interface BudgetSummaryTotals {
  budget: number;
  actual: number;
  difference: number;
}

@Component({
  selector: "balance",
  templateUrl: "./balance.template.html",
  styleUrls: ["./balance.css"],
  providers: [BalanceService, BudgetService, CategoryService, MovementService],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class BalanceComponent implements OnInit {
  public budgets: Budget[] = [];
  public categories: Category[] = [];
  public readonly budgetMovementTypes: Array<1 | 2> = [1, 2];
  public selectedBudgetCategory: {
    categoryId: string;
    categoryName: string;
    movementType: 1 | 2;
  } = null;
  public budgetSortColumn:
    | "categoryName"
    | "budget"
    | "actual"
    | "difference" = "actual";
  public budgetSortDirection: "asc" | "desc" = "desc";
  public expenseBudgetRows: BudgetSummaryRow[] = [];
  public incomeBudgetRows: BudgetSummaryRow[] = [];
  public budgetRowsWithoutActivity: BudgetSummaryRow[] = [];
  public selectedBudgetMovements: Movement[] = [];
  public displayedBudgetTotals: Record<1 | 2, BudgetSummaryTotals> = {
    1: { budget: 0, actual: 0, difference: 0 },
    2: { budget: 0, actual: 0, difference: 0 },
  };
  public budgetTotals: Record<1 | 2, Omit<BudgetSummaryTotals, "difference">> = {
    1: { budget: 0, actual: 0 },
    2: { budget: 0, actual: 0 },
  };
  public selectedTrendCategoryIds: string[] = [];
  public get selectedTrendCategories(): Category[] {
    const selectedIds = new Set(this.selectedTrendCategoryIds);
    return this.categories.filter((category) =>
      selectedIds.has(category.mct_id)
    );
  }
  public monthlyCategoryTrendChart: {
    labels: string[];
    data: number[];
    averageData: number[];
    averagePointRadii: number[];
  } = {
    labels: [],
    data: [],
    averageData: [],
    averagePointRadii: [],
  };
  private allBudgetRows: BudgetSummaryRow[] = [];
  private selectedBudgetPeriodMovements: Movement[] = [];

  public viewData: {
    balance: Array<Balance>;
    movements: Array<Movement>;
    monthBalance: Array<Balance>;
    monthList: Array<any>;
    filterNonZero: boolean;
    averageBalanceInfo: any;
    showDailyBalance: boolean;
    monthlyExpenseChart: {
      chartData: any[];
      chartLabels: string[];
      chartOptions: any;
      chartLegend: boolean;
      chartType: string;
    };
    monthlyIncomeChart: {
      chartData: any[];
      chartLabels: string[];
      chartOptions: any;
      chartLegend: boolean;
      chartType: string;
    };
    showOptions: boolean;
    monthlyExpenseVsIncomeChart: any;
    monthlyExpenseComparisonChart: any;
    monthlyExpenseComparisonFoodChart: any;
    selectedTotal: number;
    selectedIncome: number;
    selectedExpense: number;
    selectedAccountBalanceHistory: { labels: string[]; data: number[] };
    comparisonMonthlyExpense: any;
    comparisonMonthlyExpenseFood: any;
    balanceDistribution: any[];
    monthCount: number;
    categoryList: Category[];
    selectedCategories: Category[];
    movementsPerSelectedCategories: Movement[];
    movementSummary: {
      movementCount: number;
      expenseCount: number;
      incomeCount: number;
      transferCount: number;
    };
    totalsByCategory: Array<{
      category: Category;
      selected: boolean;
      total: number;
    }>;
    totalExpenses: number;
    totalSelectedCategories: number;
  } = {
    balance: [],
    movements: [],
    monthBalance: [],
    monthList: [],
    filterNonZero: true,
    averageBalanceInfo: {},
    showDailyBalance: false,
    monthlyExpenseChart: {
      chartData: [
        {
          data: [],
        },
      ],
      chartLabels: [],
      chartOptions: {
        responsive: true,
      },
      chartLegend: true,
      chartType: "pie",
    },
    monthlyIncomeChart: {
      chartData: [
        {
          data: [],
        },
      ],
      chartLabels: [],
      chartOptions: {
        responsive: true,
      },
      chartLegend: true,
      chartType: "pie",
    },
    showOptions: false,
    monthlyExpenseVsIncomeChart: {
      chartType: "bar",
      chartData: [
        {
          data: [],
        },
      ],
      chartLabels: [],
    },
    monthlyExpenseComparisonChart: {
      chartType: "line",
      chartData: [
        {
          data: [],
        },
      ],
      chartLabels: [],
    },
    monthlyExpenseComparisonFoodChart: {
      chartType: "line",
      chartData: [
        {
          data: [],
        },
      ],
      chartLabels: [],
    },
    selectedTotal: 0,
    selectedIncome: 0,
    selectedExpense: 0,
    selectedAccountBalanceHistory: { labels: [], data: [] },
    comparisonMonthlyExpense: {},
    comparisonMonthlyExpenseFood: {},
    balanceDistribution: [],
    monthCount: 5,
    categoryList: [],
    selectedCategories: [],
    movementsPerSelectedCategories: [],
    movementSummary: {
      movementCount: 0,
      expenseCount: 0,
      incomeCount: 0,
      transferCount: 0,
    },
    totalsByCategory: [],
    totalExpenses: 0,
    totalSelectedCategories: 0,
  };
  public model: {
    iterable: number;
    year: number;
    month: number;
    selectedBalance: Balance;
    movementListingView: string;
    selectedMonthName: string;
  } = {
    iterable: 0,
    year: 2017,
    month: 12,
    selectedBalance: null,
    movementListingView: "compact",
    selectedMonthName: null,
  };
  public state: {
    movementList: Movement[];
  } = {
    movementList: [],
  };

  constructor(
    private balanceService: BalanceService,
    private budgetService: BudgetService,
    private categoryService: CategoryService,
    private movementService: MovementService,
    private syncService: SyncAPI,
    private titleService: Title,
    private authenticationService: AuthenticationService,
    private notificationService: NotificationService
  ) {
    this.titleService.setTitle("Balance");
  }

  sort(a, b) {
    if (a.bal_ctg_account_type === b.bal_ctg_account_type) {
      return a.bal_txt_account > b.bal_txt_account ? 1 : -1;
    }
    return a.bal_ctg_account_type > b.bal_ctg_account_type ? 1 : -1;
  }

  refreshData() {
    let shouldCheckForCurrentBalance = false;
    if (this.model.iterable === 0) {
      shouldCheckForCurrentBalance = true;
      this.model.iterable =
        new Date().getFullYear() * 100 + (new Date().getMonth() + 1);
    }
    this.parseIterable();

    this.balanceService.getAll().then((list: Array<Balance>) => {
      this.viewData.balance = list;

      this.viewData.monthBalance = this.filterMonthBalance();
      this.viewData.balanceDistribution = this.balanceDistribution(
        this.viewData.monthBalance
      );

      // TODO: add list of year/months of balance for combo box
      this.viewData.monthList = this.balanceService.monthList();

      if (shouldCheckForCurrentBalance) {
        this.checkCurrentBalance(list);
      }

      this.monthlyIncomeVsExpense();
    });
    this.movementService.getAll().then((list: Array<Movement>) => {
      this.state.movementList = list.map((movement) => {
        movement.mov_date = new Date(String(movement.mov_date));
        movement.mov_ctg_type = Number(movement.mov_ctg_type);
        movement.mov_ctg_status = Number(movement.mov_ctg_status);
        return movement;
      });
      this.updateMonthlyCategoryTrend();
      this.updateBudgetSummary();
      this.monthlyTotals();
    });
    this.loadBudgetData();
    this.notificationService.notifyWithOptions("Data refreshed correctly", {
      title: "Balance",
    });
    return null;
  }

  ngOnInit() {
    this.refreshData();
  }

  private async loadBudgetData(): Promise<void> {
    try {
      const [budgets, categories] = await Promise.all([
        this.budgetService.getAll(),
        this.categoryService.getAll(),
      ]);
      this.budgets = budgets;
      this.categories = categories;
      this.updateMonthlyCategoryTrend();
      this.updateBudgetSummary();
    } catch (error) {
      this.notificationService.notify(
        `No se pudieron cargar presupuestos y categorías: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  getBudgetRows(movementType: 1 | 2): BudgetSummaryRow[] {
    return movementType === 1 ? this.expenseBudgetRows : this.incomeBudgetRows;
  }

  getDisplayedBudgetTotals(movementType: 1 | 2): BudgetSummaryTotals {
    return this.displayedBudgetTotals[movementType];
  }

  getBudgetRowsWithoutActivity(): BudgetSummaryRow[] {
    return this.budgetRowsWithoutActivity;
  }

  sortBudgetRows(
    column: "categoryName" | "budget" | "actual" | "difference"
  ): void {
    if (this.budgetSortColumn === column) {
      this.budgetSortDirection =
        this.budgetSortDirection === "asc" ? "desc" : "asc";
    } else {
      this.budgetSortColumn = column;
      this.budgetSortDirection = column === "categoryName" ? "asc" : "desc";
    }
    this.updateBudgetPresentation();
  }

  private compareBudgetRows(a: BudgetSummaryRow, b: BudgetSummaryRow): number {
    const direction = this.budgetSortDirection === "asc" ? 1 : -1;
    const left = a[this.budgetSortColumn];
    const right = b[this.budgetSortColumn];
    const comparison =
      this.budgetSortColumn === "categoryName"
        ? String(left).localeCompare(String(right), "es")
        : Number(left) - Number(right);
    return (
      direction * comparison ||
      a.categoryName.localeCompare(b.categoryName, "es")
    );
  }

  private updateBudgetSummary(): void {
    const categoryById = new Map(
      this.categories.map((category) => [String(category.mct_id), category])
    );
    const budgetByCategory = new Map<string, Budget>();
    this.budgets
      .filter(
        (budget) =>
          Number(budget.bud_year) === this.model.year &&
          Number(budget.bud_month) === this.model.month &&
          Number(budget.bud_ctg_status) === 1
      )
      .forEach((budget) =>
        budgetByCategory.set(String(budget.bud_id_category), budget)
      );

    const periodMovements = this.getSelectedPeriodMovements();
    this.selectedBudgetPeriodMovements = periodMovements;
    const movementTotalsByCategory = new Map<
      string,
      { expenses: number; incomes: number }
    >();
    const movementCategoryNameById = new Map<string, string>();
    const actualTotals = {
      1: 0,
      2: 0,
    };
    periodMovements.forEach((movement) => {
      if (movement.mov_ctg_type !== 1 && movement.mov_ctg_type !== 2) {
        return;
      }
      const amount = this.absoluteValue(Number(movement.mov_amount));
      actualTotals[movement.mov_ctg_type] += amount;
      const categoryId = movement.mov_id_category
        ? String(movement.mov_id_category)
        : "";
      if (movement.mov_txt_category) {
        movementCategoryNameById.set(categoryId, movement.mov_txt_category);
      }
      const totals = movementTotalsByCategory.get(categoryId) || {
        expenses: 0,
        incomes: 0,
      };
      if (movement.mov_ctg_type === 1) {
        totals.expenses += amount;
      } else {
        totals.incomes += amount;
      }
      movementTotalsByCategory.set(categoryId, totals);
    });
    const categoryIds = new Set<string>([
      ...this.categories.map((category) => String(category.mct_id)),
      ...budgetByCategory.keys(),
      ...movementTotalsByCategory.keys(),
    ]);

    this.allBudgetRows = Array.from(categoryIds).map((categoryId) => {
      const categoryBudget = budgetByCategory.get(categoryId);
      const categoryTotals = movementTotalsByCategory.get(categoryId) || {
        expenses: 0,
        incomes: 0,
      };
      const movementType: 1 | 2 = categoryBudget
        ? Number(categoryBudget.bud_ctg_type) === 1
          ? 1
          : 2
        : categoryTotals.expenses > 0
        ? 1
        : 2;
      const budget = categoryBudget
        ? this.absoluteValue(Number(categoryBudget.bud_expected_amount))
        : 0;
      const actual =
        movementType === 1 ? categoryTotals.expenses : categoryTotals.incomes;
      const difference =
        movementType === 1 ? budget - actual : actual - budget;

      return {
        categoryId,
        categoryName:
          categoryById.get(categoryId)?.mct_name ||
          categoryBudget?.bud_txt_category ||
          movementCategoryNameById.get(categoryId) ||
          "Sin categoría",
        movementType,
        budget,
        actual,
        difference,
      };
    });
    const budgetTotals = { 1: 0, 2: 0 };
    budgetByCategory.forEach((item) => {
      const movementType = Number(item.bud_ctg_type);
      if (movementType === 1 || movementType === 2) {
        budgetTotals[movementType] += this.absoluteValue(
          Number(item.bud_expected_amount)
        );
      }
    });
    this.budgetTotals = {
      1: { budget: budgetTotals[1], actual: actualTotals[1] },
      2: { budget: budgetTotals[2], actual: actualTotals[2] },
    };
    this.updateBudgetPresentation();
    this.updateSelectedBudgetMovements();
  }

  private updateBudgetPresentation(): void {
    const displayedRows = this.allBudgetRows.filter(
      (row) => row.actual !== 0 || row.budget !== 0
    );
    this.expenseBudgetRows = displayedRows
      .filter((row) => row.movementType === 1)
      .sort((a, b) => this.compareBudgetRows(a, b));
    this.incomeBudgetRows = displayedRows
      .filter((row) => row.movementType === 2)
      .sort((a, b) => this.compareBudgetRows(a, b));
    this.budgetRowsWithoutActivity = this.allBudgetRows.filter(
      (row) => row.actual === 0 && row.budget === 0
    );
    this.displayedBudgetTotals = {
      1: this.sumBudgetRows(this.expenseBudgetRows),
      2: this.sumBudgetRows(this.incomeBudgetRows),
    };
  }

  private sumBudgetRows(rows: BudgetSummaryRow[]): BudgetSummaryTotals {
    return rows.reduce(
      (totals, row) => ({
        budget: totals.budget + row.budget,
        actual: totals.actual + row.actual,
        difference: totals.difference + row.difference,
      }),
      { budget: 0, actual: 0, difference: 0 }
    );
  }

  getBudgetTotals(
    movementType: 1 | 2
  ): Omit<BudgetSummaryTotals, "difference"> {
    return this.budgetTotals[movementType];
  }

  getBudgetDifference(movementType: 1 | 2): number {
    const totals = this.budgetTotals[movementType];
    return movementType === 1
      ? totals.budget - totals.actual
      : totals.actual - totals.budget;
  }

  getSelectedMonthName(): string {
    return DateUtils.getMonthName(this.model.month);
  }

  selectBudgetCategory(row: {
    categoryId: string;
    categoryName: string;
    movementType: 1 | 2;
  }): void {
    this.selectedBudgetCategory = row;
    this.updateSelectedBudgetMovements();
  }

  clearSelectedBudgetCategory(): void {
    this.selectedBudgetCategory = null;
    this.selectedBudgetMovements = [];
  }

  private updateSelectedBudgetMovements(): void {
    if (!this.selectedBudgetCategory) {
      this.selectedBudgetMovements = [];
      return;
    }
    this.selectedBudgetMovements = this.selectedBudgetPeriodMovements.filter(
      (movement) =>
        movement.mov_ctg_type === this.selectedBudgetCategory.movementType &&
        (movement.mov_id_category
          ? String(movement.mov_id_category)
          : "") === this.selectedBudgetCategory.categoryId
    );
  }

  private getSelectedPeriodMovements(): Movement[] {
    return this.state.movementList.filter((movement) => {
      const date = new Date(String(movement.mov_date));
      return (
        Number(movement.mov_ctg_status) === 1 &&
        date.getFullYear() === this.model.year &&
        date.getMonth() + 1 === this.model.month
      );
    });
  }

  fetchBalance(): Promise<any> {
    return this.balanceService.getAll().then((list: Array<Balance>) => {
      this.viewData.balance = list;

      this.viewData.monthBalance = this.filterMonthBalance();
      this.viewData.monthList = this.balanceService.monthList();
      this.viewData.balanceDistribution = this.balanceDistribution(
        this.viewData.monthBalance
      );
      this.monthlyIncomeVsExpense();
      return true;
    });
  }

  balanceDistribution(monthBalance: Balance[]) {
    return [...Array(7).keys()]
      .map((i) => ({
        type: i,
        total: monthBalance
          .filter((b) => b.bal_ctg_account_type === i)
          .reduce((sum, current) => sum + current.bal_final, 0),
        name:
          monthBalance.find((b) => b.bal_ctg_account_type === i) &&
          monthBalance.find((b) => b.bal_ctg_account_type === i)
            .bal_txt_account_type,
      }))
      .filter((t) => t.name);
  }

  getCapitalTotal(): number {
    const capital = this.viewData.balanceDistribution.find(
      (item) => item.name && item.name.toUpperCase() === "CAPITAL"
    );
    return capital ? Number(capital.total) || 0 : 0;
  }

  getOtherAccountTypeTotal(): number {
    return this.viewData.balanceDistribution
      .filter((item) => item.name && item.name.toUpperCase() !== "CAPITAL")
      .reduce((sum, item) => sum + (Number(item.total) || 0), 0);
  }

  absoluteValue(value: number): number {
    return Math.abs(Number(value) || 0);
  }

  maxCapitalComparisonValue(): number {
    const maxValue = Math.max(
      this.absoluteValue(this.getCapitalTotal()),
      this.absoluteValue(this.getOtherAccountTypeTotal())
    );
    return maxValue > 0 ? maxValue * 1.1 : 1;
  }

  getCurrentMonthTopMovements(): Movement[] {
    const currentMonth = this.model.iterable || 0;
    const year = Math.floor(currentMonth / 100);
    const month = currentMonth % 100;

    if (!year || !month) {
      return [];
    }

    return this.state.movementList
      .filter((movement) => {
        const movementDate = new Date(movement.mov_date);
        const isExpense = movement.mov_ctg_type === 1;
        const isTransfer = movement.mov_ctg_type === 3;
        return (
          isExpense &&
          !isTransfer &&
          movementDate.getFullYear() === year &&
          movementDate.getMonth() + 1 === month
        );
      })
      .sort(
        (a, b) =>
          this.absoluteValue(Number(b.mov_amount) || 0) -
          this.absoluteValue(Number(a.mov_amount) || 0)
      )
      .slice(0, 10);
  }

  getCurrentMonthTopMovementsTotal(): number {
    return this.getCurrentMonthTopMovements().reduce(
      (sum, movement) => sum + this.absoluteValue(Number(movement.mov_amount) || 0),
      0
    );
  }

  getCurrentMonthTopIncomeMovements(): Movement[] {
    const currentMonth = this.model.iterable || 0;
    const year = Math.floor(currentMonth / 100);
    const month = currentMonth % 100;

    if (!year || !month) {
      return [];
    }

    return this.state.movementList
      .filter((movement) => {
        const movementDate = new Date(movement.mov_date);
        const isIncome = movement.mov_ctg_type === 2;
        const isTransfer = movement.mov_ctg_type === 3;
        return (
          isIncome &&
          !isTransfer &&
          movementDate.getFullYear() === year &&
          movementDate.getMonth() + 1 === month
        );
      })
      .sort(
        (a, b) =>
          this.absoluteValue(Number(b.mov_amount) || 0) -
          this.absoluteValue(Number(a.mov_amount) || 0)
      )
      .slice(0, 10);
  }

  getCurrentMonthTopIncomeMovementsTotal(): number {
    return this.getCurrentMonthTopIncomeMovements().reduce(
      (sum, movement) => sum + this.absoluteValue(Number(movement.mov_amount) || 0),
      0
    );
  }

  getCurrentMonthTopTransfers(): Movement[] {
    const currentMonth = this.model.iterable || 0;
    const year = Math.floor(currentMonth / 100);
    const month = currentMonth % 100;

    if (!year || !month) {
      return [];
    }

    return this.state.movementList
      .filter((movement) => {
        const movementDate = new Date(movement.mov_date);
        const isTransfer = movement.mov_ctg_type === 3;
        return (
          isTransfer &&
          movementDate.getFullYear() === year &&
          movementDate.getMonth() + 1 === month
        );
      })
      .sort(
        (a, b) =>
          this.absoluteValue(Number(b.mov_amount) || 0) -
          this.absoluteValue(Number(a.mov_amount) || 0)
      )
      .slice(0, 10);
  }

  getCurrentMonthTopTransfersTotal(): number {
    return this.getCurrentMonthTopTransfers().reduce(
      (sum, movement) => sum + this.absoluteValue(Number(movement.mov_amount) || 0),
      0
    );
  }

  updateSelectedAccountBalanceHistory(): void {
    if (!this.model.selectedBalance?.bal_id_account) {
      this.viewData.selectedAccountBalanceHistory = { labels: [], data: [] };
      return;
    }

    const accountId = this.model.selectedBalance.bal_id_account;
    const selectedYear = this.model.year;
    const selectedMonth = this.model.month;
    const labels: string[] = [];
    const data: number[] = [];

    for (let monthOffset = 17; monthOffset >= 0; monthOffset--) {
      const date = new Date(selectedYear, selectedMonth - 1 - monthOffset, 1);
      const year = date.getFullYear();
      const month = date.getMonth() + 1;
      const accountBalance = this.viewData.balance.find(
        (balance) =>
          balance.bal_id_account === accountId &&
          balance.bal_year === year &&
          balance.bal_month === month
      );

      labels.push(
        date.toLocaleDateString("es-ES", { month: "short", year: "numeric" })
      );
      data.push(accountBalance ? Number(accountBalance.bal_final) || 0 : 0);
    }

    this.viewData.selectedAccountBalanceHistory = { labels, data };
  }

  getCurrentMonthTopCategories(): Array<{
    category: string;
    total: number;
    count: number;
  }> {
    const currentMonth = this.model.iterable || 0;
    const year = Math.floor(currentMonth / 100);
    const month = currentMonth % 100;

    if (!year || !month) {
      return [];
    }

    const categoryTotals = new Map<
      string,
      { total: number; count: number }
    >();

    this.state.movementList
      .filter((movement) => {
        const movementDate = new Date(movement.mov_date);
        return (
          movement.mov_ctg_type === 1 &&
          movementDate.getFullYear() === year &&
          movementDate.getMonth() + 1 === month
        );
      })
      .forEach((movement) => {
        const categoryName = movement.mov_txt_category || "Sin categoría";
        const existing = categoryTotals.get(categoryName) || {
          total: 0,
          count: 0,
        };
        existing.total += this.absoluteValue(Number(movement.mov_amount) || 0);
        existing.count += 1;
        categoryTotals.set(categoryName, existing);
      });

    return Array.from(categoryTotals.entries())
      .map(([category, data]) => ({
        category,
        total: data.total,
        count: data.count,
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);
  }

  getCurrentMonthTopCategoriesTotal(): number {
    return this.getCurrentMonthTopCategories().reduce(
      (sum, item) => sum + item.total,
      0
    );
  }

  getCurrentMonthExpenseTotal(): number {
    const currentMonth = this.model.iterable || 0;
    const year = Math.floor(currentMonth / 100);
    const month = currentMonth % 100;

    if (!year || !month) {
      return 0;
    }

    return this.state.movementList
      .filter((movement) => {
        const movementDate = new Date(movement.mov_date);
        return (
          movement.mov_ctg_type === 1 &&
          movementDate.getFullYear() === year &&
          movementDate.getMonth() + 1 === month
        );
      })
      .reduce((sum, movement) => sum + this.absoluteValue(Number(movement.mov_amount) || 0), 0);
  }

  getCapitalDifference(): number {
    const capital = this.getCapitalTotal();
    const others = this.getOtherAccountTypeTotal();
    return Math.abs(capital + others);
  }

  parseIterable() {
    this.model.year = Math.floor(this.model.iterable / 100);
    this.model.month = this.model.iterable % 100;
  }

  reloadBalance() {
    this.parseIterable();
    this.updateMonthlyCategoryTrend();
    this.updateBudgetSummary();
    this.viewData.monthBalance = this.filterMonthBalance();
    this.viewData.balanceDistribution = this.balanceDistribution(
      this.viewData.monthBalance
    );
    if (this.model.selectedBalance) {
      this.model.selectedBalance = this.viewData.balance.find(
        (b) =>
          b.bal_id_account === this.model.selectedBalance.bal_id_account &&
          b.bal_year === this.model.year &&
          b.bal_month === this.model.month
      );
      this.renderMovements(this.model.selectedBalance, undefined);
    }
    this.monthlyTotals();
    this.monthlyIncomeVsExpense();
    this.updateSelectedAccountBalanceHistory();
  }

  filterMonthBalance() {
    let filter = (b: Balance) =>
      b.bal_year == this.model.year && b.bal_month == this.model.month;
    if (this.viewData.filterNonZero) {
      filter = (b: Balance) =>
        b.bal_year == this.model.year &&
        b.bal_month == this.model.month &&
        !(
          b.bal_initial === 0 &&
          b.bal_charges === 0 &&
          b.bal_withdrawals === 0 &&
          b.bal_final === 0
        );
    }

    return this.balanceService
      .list()
      .filter((b: Balance) => filter(b))
      .sort(this.sort);
  }

  toggleFilterNonZero() {
    this.viewData.filterNonZero = !this.viewData.filterNonZero;
    this.viewData.monthBalance = this.filterMonthBalance();
    this.viewData.balanceDistribution = this.balanceDistribution(
      this.viewData.monthBalance
    );
  }

  renderMovements(balance: Balance, event: Event) {
    event && event.preventDefault && event.preventDefault();
    const url = `/api/movements/average-balance?account=${balance.bal_id_account}&checkday=true&year=${balance.bal_year}&month=${balance.bal_month}`;
    this.syncService.get(url).then((response) => {
      this.viewData.averageBalanceInfo = response;
      this.viewData.averageBalanceInfo.startingDate = new Date(
        this.viewData.averageBalanceInfo.startingDate
      );
      this.viewData.averageBalanceInfo.finalDate = new Date(
        this.viewData.averageBalanceInfo.finalDate
      );
      this.viewData.averageBalanceInfo.dailyBalance =
        this.viewData.averageBalanceInfo.dailyBalance.map((balance, index) => ({
          date: DateUtils.addDays(
            this.viewData.averageBalanceInfo.startingDate,
            index
          ),
          balance,
        }));
    });
    this.movementService.getAll().then((list: Array<Movement>) => {
      let ref = balance.bal_year * 100 + balance.bal_month;
      this.viewData.movements = list.filter((m) => {
        let movRef =
          new Date(m.mov_date).getFullYear() * 100 +
          (new Date(m.mov_date).getMonth() + 1);
        return (
          ref === movRef &&
          (balance.bal_id_account === m.mov_id_account ||
            balance.bal_id_account === m.mov_id_account_to)
        );
      });
      this.model.selectedBalance = balance;
      this.model.selectedMonthName = DateUtils.getMonthName(balance.bal_month);
      this.updateSelectedAccountBalanceHistory();
      console.log(
        `movements fetched for balance`,
        balance,
        this.viewData.movements
      );
    });
  }

  toggleDailyBalance() {
    this.viewData.showDailyBalance = !this.viewData.showDailyBalance;
  }

  formatCurrency(value: number): string {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 2,
    }).format(value || 0);
  }

  monthlyTotals() {
    this.parseIterable();
    const movementList: Movement[] = this.state.movementList.filter(
      (item) =>
        item.mov_date.getFullYear() === this.model.year &&
        item.mov_date.getMonth() + 1 === this.model.month
    );
    type T = { title: string; movements: Movement[]; total: number };

    this.viewData.selectedCategories = [];
    this.viewData.movementsPerSelectedCategories = [];

    this.viewData.movementSummary.movementCount = movementList.length;
    this.viewData.movementSummary.expenseCount = movementList.filter(
      (m) => m.mov_ctg_type === 1
    ).length;
    this.viewData.movementSummary.incomeCount = movementList.filter(
      (m) => m.mov_ctg_type === 2
    ).length;
    this.viewData.movementSummary.transferCount = movementList.filter(
      (m) => m.mov_ctg_type === 3
    ).length;

    const data = {
      income: movementList
        .filter((item) => item.mov_ctg_type === 2)
        .reduce((previous, item) => {
          const categoryGroup: T = previous.find(
            (x) => x.title === item.mov_txt_category
          );
          if (categoryGroup) {
            categoryGroup.movements.push(item);
            categoryGroup.total += item.mov_amount;
          } else {
            previous.push({
              title: item.mov_txt_category,
              movements: [item],
              total: item.mov_amount,
            });
          }
          return previous;
        }, []),
      expenses: movementList
        .filter((item) => item.mov_ctg_type === 1)
        .reduce((previous, item) => {
          const categoryGroup: T = previous.find(
            (x) => x.title === item.mov_txt_category
          );
          if (categoryGroup) {
            categoryGroup.movements.push(item);
            categoryGroup.total += item.mov_amount;
          } else {
            previous.push({
              title: item.mov_txt_category,
              movements: [item],
              total: item.mov_amount,
            });
          }
          return previous;
        }, []),
    };

    // include totals
    data.income.forEach((item) => {
      item["total"] = item.movements.reduce((p, x) => p + x.mov_amount, 0);
    });

    data.expenses.forEach((item) => {
      item["total"] = item.movements.reduce((p, x) => p + x.mov_amount, 0);
    });
    console.log("monthlyTotals", data);

    // get category listing
    const { monthCount } = this.viewData;
    const { year, month } = this.model;
    const initialDate: Date = DateUtils.addMonths(
      new Date(year, month - 1, 1, 0, 0, 0),
      -1 * monthCount
    );
    const finalDate: Date = new Date(year, month + 1, 1);
    let categoryList: Category[] = [];

    this.state.movementList
      .filter(
        (m) =>
          m.mov_date.getTime() >= initialDate.getTime() &&
          finalDate.getTime() > m.mov_date.getTime() &&
          m.mov_ctg_type === 1
      )
      .map(
        (m) =>
          new Category({
            mct_id: m.mov_id_category,
            mct_name: m.mov_txt_category,
          })
      )
      .forEach((c) => {
        if (!categoryList.find((cat) => cat.mct_id === c.mct_id)) {
          categoryList.push(c);
        }
      });
    categoryList = categoryList.sort((a, b) =>
      a.mct_name > b.mct_name ? 1 : -1
    );
    this.viewData.categoryList = categoryList;

    const chartExpenses = this.viewData.monthlyExpenseChart;
    chartExpenses.chartData = [
      { data: data.expenses.map((item) => item.total), label: "Expenses" },
    ];
    chartExpenses.chartLabels = data.expenses.map(
      (item) => `${item.title} (${item.movements.length})`
    );

    const chartIncome = this.viewData.monthlyIncomeChart;
    chartIncome.chartData = [
      { data: data.income.map((item) => item.total), label: "Income" },
    ];
    chartIncome.chartLabels = data.income.map(
      (item) => `${item.title} (${item.movements.length})`
    );

    this.monthlyExpenseComparison();
    this.monthlyExpenseComparisonFood();
  }

  updateMonthlyCategoryTrend(): void {
    const { year, month } = this.model;
    if (!year || !month) {
      this.monthlyCategoryTrendChart = {
        labels: [],
        data: [],
        averageData: [],
        averagePointRadii: [],
      };
      return;
    }

    const selectedCategoryIds = new Set(this.selectedTrendCategoryIds);
    const monthCount = 18;
    const months = Array.from({ length: monthCount }, (_, index) => {
      const date = new Date(year, month - monthCount + 1 + index, 1);
      return {
        key: `${date.getFullYear()}-${date.getMonth()}`,
        label: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
          2,
          "0"
        )}`,
      };
    });
    const totalsByMonth = new Map(months.map(({ key }) => [key, 0]));

    this.state.movementList.forEach((movement) => {
      if (
        Number(movement.mov_ctg_status) !== 1 ||
        !selectedCategoryIds.has(String(movement.mov_id_category)) ||
        (movement.mov_ctg_type !== 1 && movement.mov_ctg_type !== 2)
      ) {
        return;
      }

      const date = new Date(movement.mov_date);
      if (!Number.isFinite(date.getTime())) {
        return;
      }
      const key = `${date.getFullYear()}-${date.getMonth()}`;
      if (totalsByMonth.has(key)) {
        totalsByMonth.set(
          key,
          (totalsByMonth.get(key) || 0) +
            this.absoluteValue(Number(movement.mov_amount) || 0)
        );
      }
    });

    const data = months.map(({ key }) => totalsByMonth.get(key) || 0);
    const average =
      data.reduce((total, amount) => total + amount, 0) / data.length;
    this.monthlyCategoryTrendChart = {
      labels: months.map(({ label }) => label),
      data,
      averageData: data.map(() => average),
      averagePointRadii: data.map((_, index) =>
        index === Math.floor(data.length / 2) ? 4 : 0
      ),
    };
  }

  parseModel(): { parsedYear: number; parsedMonth: number } {
    this.model.iterable = parseInt(this.model.iterable + "");
    const parsedYear: number = Math.floor(this.model.iterable / 100);
    const parsedMonth: number = this.model.iterable % 100;
    return {
      parsedYear,
      parsedMonth,
    };
  }

  rebuild() {
    const model = this.parseModel();

    this.syncService
      .post("/api/balance/rebuild", {
        year: model.parsedYear,
        month: model.parsedMonth,
        user: this.authenticationService.currentUserValue.username,
      })
      .then(this.fetchBalance.bind(this))
      .then(() => {
        this.notificationService.notify(
          "Rebuild finished correctly, balances are updated"
        );
      });
  }

  transfer() {
    const model = this.parseModel();

    this.syncService
      .post("/api/balance/transfer", {
        year: model.parsedYear,
        month: model.parsedMonth,
        user: this.authenticationService.currentUserValue.username,
      })
      .then(this.fetchBalance.bind(this))
      .then(() => {
        this.notificationService.notify(
          "Transfer finished correctly, balances are updated"
        );
      });
  }

  rebuildAndTransfer() {
    const model = this.parseModel();

    this.syncService
      .post("/api/balance/rebuild-and-transfer", {
        year: model.parsedYear,
        month: model.parsedMonth,
        user: this.authenticationService.currentUserValue.username,
      })
      .then(this.fetchBalance.bind(this))
      .then(() => {
        this.notificationService.notify(
          "Rebuild and transfer finished correctly, balances are updated"
        );
      });
  }

  rebuildAndTransferUntilCurrentMonth() {
    const model = this.parseModel();

    this.syncService
      .post("/api/balance/rebuild-and-transfer-range", {
        year: model.parsedYear,
        month: model.parsedMonth,
        user: this.authenticationService.currentUserValue.username,
      })
      .then(this.fetchBalance.bind(this))
      .then(() => {
        this.notificationService.notify(
          "Rebuild and transfer finished correctly, balances are updated"
        );
      });
  }

  monthlyIncomeVsExpense() {
    this.parseIterable();
    const capitalAccountId: string = "1";
    const itemCount: number = 18;
    const selectedYear = this.model.year;
    const selectedMonth = this.model.month;

    const monthList: {
      iterable: number;
      year: number;
      month: number;
      name: string;
    }[] = Array.from({ length: itemCount }, (_, index) => {
      const target = new Date(selectedYear, selectedMonth - 1 - (itemCount - 1 - index), 1);
      return {
        iterable: target.getFullYear() * 100 + (target.getMonth() + 1),
        year: target.getFullYear(),
        month: target.getMonth() + 1,
        name: `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}`,
      };
    });

    const capitalBalanceMonthly: Balance[] = this.balanceService
      .list()
      .filter((b) => b.bal_id_account === capitalAccountId);
    const graphData = {
      chartLabels: monthList.map((m) => m.name),
      chartData: [
        {
          label: `Income`,
          backgroundColor: "rgb(54, 162, 235)",
          borderColor: "rgb(54, 162, 235)",
          data: monthList.map(
            (m) =>
              capitalBalanceMonthly.find(
                (b) => b.bal_year === m.year && b.bal_month === m.month
              )?.bal_withdrawals || 0
          ),
        },
        {
          label: `Expenses`,
          backgroundColor: "rgb(255, 99, 132)",
          borderColor: "rgb(255, 99, 132)",
          data: monthList.map(
            (m) =>
              capitalBalanceMonthly.find(
                (b) => b.bal_year === m.year && b.bal_month === m.month
              )?.bal_charges || 0
          ),
        },
        {
          label: `Final`,
          backgroundColor: "rgb(75, 192, 192)",
          borderColor: "rgb(75, 192, 192)",
          data: monthList.map(
            (m) =>
              (capitalBalanceMonthly.find(
                (b) => b.bal_year === m.year && b.bal_month === m.month
              )?.bal_final || 0) * -1
          ),
        },
      ],
      chartType: "bar",
    };

    this.viewData.monthlyExpenseVsIncomeChart = graphData;
  }

  /**
   * Check if there's balance for current month, if it is proceed with rendering.
   * If it isn't look for balance on previous month,
   * - if no balance is found, proceed with rendering,
   * - if balance is found, do a balance transfer from previous to current month
   */
  checkCurrentBalance(balanceList: Balance[]) {
    const currentMonthIterable: number = this.model.iterable;
    const previousMonthIterable: number = DateUtils.getIterablePreviousMonth(
      this.model.year,
      this.model.month
    ).iterable;

    const existsBalanceForCurrentMonth: boolean =
      balanceList.filter(
        (b) => b.bal_year * 100 + b.bal_month === currentMonthIterable
      ).length > 0;

    if (!existsBalanceForCurrentMonth) {
      const existsBalanceForPreviousMonth: boolean =
        balanceList.filter(
          (b) => b.bal_year * 100 + b.bal_month === previousMonthIterable
        ).length > 0;

      if (existsBalanceForPreviousMonth) {
        this.model.iterable = previousMonthIterable;
        this.transfer();
      }
    }
  }

  selectMovement({
    value: movement,
    event,
  }: {
    value: Movement;
    event: Event;
  }) {
    const factor = event.target["checked"] ? 1 : -1;
    if (
      movement.mov_ctg_type === 1 ||
      (movement.mov_ctg_type === 3 &&
        movement.mov_id_account === this.model.selectedBalance.bal_id_account)
    ) {
      this.viewData.selectedExpense += factor * movement.mov_amount;
    }
    if (
      movement.mov_ctg_type === 2 ||
      (movement.mov_ctg_type === 3 &&
        movement.mov_id_account_to ===
          this.model.selectedBalance.bal_id_account)
    ) {
      this.viewData.selectedIncome += factor * movement.mov_amount;
    }

    this.viewData.selectedTotal =
      this.viewData.selectedIncome - this.viewData.selectedExpense;
  }

  monthlyExpenseComparison() {
    this.parseIterable();
    const monthCount = 5;

    this.viewData.comparisonMonthlyExpense = totalExpenseByDate(
      this.state.movementList,
      this.model.year,
      this.model.month,
      monthCount
    );
    console.log(
      "comparison day by day",
      this.viewData.comparisonMonthlyExpense
    );

    const data = this.viewData.comparisonMonthlyExpense;
    const graphData = {
      chartLabels: data.dailyTotals.map((d) => d.day),
      chartData: [...Array(monthCount + 1).keys()].map((i) => ({
        label: `${DateUtils.getMonthName(
          (this.model.month - i + 12) % 12 === 0
            ? 12
            : (this.model.month - i + 12) % 12
        )} ${
          this.model.month - i > 0 ? this.model.year : this.model.year - 1
        } ${
          data.dailyTotals.map(
            (t) => `$${t[`expenseMonth${i}`]} (${t[`expenseMonthCount${i}`]})`
          )[
            DateUtils.lastDayInMonth(
              this.model.year,
              (this.model.month - i + 12) % 12 === 0
                ? 12
                : (this.model.month - i + 12) % 12
            ) - 1
          ]
        }`,
        fill: false,
        data: data.dailyTotals.map((t) => t[`expenseMonth${i}`]),
      })),
      chartType: "line",
    };
    console.log("-- graphData", graphData);

    this.viewData.monthlyExpenseComparisonChart = graphData;
  }

  monthlyExpenseComparisonFood() {
    this.parseIterable();
    const monthCount = 5;

    this.viewData.comparisonMonthlyExpenseFood = totalExpenseByDate(
      this.state.movementList,
      this.model.year,
      this.model.month,
      monthCount,
      (m) =>
        !!this.viewData.selectedCategories.find(
          (c) => c.mct_id === m.mov_id_category
        )
    );
    console.log(
      "comparison day by day food",
      this.viewData.comparisonMonthlyExpenseFood
    );

    const data = this.viewData.comparisonMonthlyExpenseFood;
    const graphData = {
      chartLabels: data.dailyTotals.map((d) => d.day),
      chartData: [...Array(monthCount + 1).keys()].map((i) => ({
        label: `${DateUtils.getMonthName(
          (this.model.month - i + 12) % 12 === 0
            ? 12
            : (this.model.month - i + 12) % 12
        )} ${
          this.model.month - i > 0 ? this.model.year : this.model.year - 1
        } ${
          data.dailyTotals.map(
            (t) => `${t[`expenseMonth${i}`]} (${t[`expenseMonthCount${i}`]})`
          )[
            DateUtils.lastDayInMonth(
              this.model.year,
              (this.model.month - i + 12) % 12 === 0
                ? 12
                : (this.model.month - i + 12) % 12
            ) - 1
          ]
        }`,
        fill: false,
        data: data.dailyTotals.map((t) => t[`expenseMonth${i}`]),
      })),
      chartType: "line",
    };

    this.viewData.totalsByCategory = this.viewData.categoryList
      .map((category) => ({
        category,
        selected: false,
        total: totalExpenseByDate(
          this.state.movementList,
          this.model.year,
          this.model.month,
          1,
          (m) => category.mct_id === m.mov_id_category
        ).dailyTotals.at(
          DateUtils.lastDayInMonth(this.model.year, this.model.month) - 1
        )[`expenseMonth0`],
      }))
      .sort((a, b) => {
        if (a.total > b.total) {
          return -1;
        }
        if (a.total < b.total) {
          return 1;
        }
        return a.category.mct_name > b.category.mct_name ? 1 : -1;
      });

    this.viewData.totalExpenses = this.viewData.totalsByCategory.reduce(
      (total, current) => {
        return total + current.total;
      },
      0
    );

    this.viewData.totalSelectedCategories = 0;
    // replicate selected categories
    this.viewData.selectedCategories.forEach((s) => {
      const c = this.viewData.totalsByCategory.find(
        (e) => e.category.mct_id === s.mct_id
      );
      c.selected = true;
      this.viewData.totalSelectedCategories += c.total;
    });

    this.viewData.monthlyExpenseComparisonFoodChart = graphData;
  }

  toggleCategorySelection(id: string, event: Event) {
    const findCategory = (c: Category) => c.mct_id === id;

    if (event.target["checked"]) {
      if (!this.viewData.selectedCategories.find(findCategory)) {
        this.viewData.selectedCategories.push(
          this.viewData.categoryList.find(findCategory)
        );
      }
    } else {
      if (this.viewData.selectedCategories.find(findCategory)) {
        this.viewData.selectedCategories.splice(
          this.viewData.selectedCategories.findIndex(findCategory),
          1
        );
      }
    }

    const { year, month } = this.model;
    const initialDate: Date = new Date(year, month - 1, 1);
    const finalDate: Date = new Date(year, month, 1);

    this.viewData.movementsPerSelectedCategories =
      this.state.movementList.filter(
        (m) =>
          m.mov_date.getTime() >= initialDate.getTime() &&
          m.mov_date.getTime() < finalDate.getTime() &&
          m.mov_ctg_type === 1 &&
          !!this.viewData.selectedCategories.find(
            (c) => c.mct_id === m.mov_id_category
          )
      );

    this.monthlyExpenseComparisonFood();
  }

  selectAllCategories() {
    this.viewData.categoryList.forEach(({ mct_id }) => {
      document.querySelector(`input[type=checkbox]#cat${mct_id}`)["click"]();
    });
  }
}
